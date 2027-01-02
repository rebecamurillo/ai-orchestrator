"""A turn of the Operator's senior session (AD-8, AD-21, AD-23): the message that queues it,
and the two engine steps of its own workflow, outside the walk.

`post_message` is the request's half. Under the Run's row lock it refuses or adds one
`queued` `session` attempt, commits, and only then asks the engine for the turn, so the
workflow never reads an attempt that is not there. A failed enqueue closes that attempt.

`run_turn` is the `session_turn` step and `commit_turn` the `session_commit` step. The
workflow calls the second on every path, so a turn is always closed and billed, and committed
when it dispatched and the Run has not ended. A part of the close that fails is named on the
turn and leaves the rest of the close, and the turn's own status, standing.

Both steps read the turn afresh, so a step the engine re-executes after a crash finds what
the last one left: a `running` turn is interrupted rather than dispatched twice, and a
commit over a clean tree commits nothing.

Every write is an `attempt` row, its own `status` included; nothing here writes a Run or
Step status (AD-8, as amended for AD-23).
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, replace
from typing import Any
from uuid import UUID

import structlog

from orchestrator.application.rules import budget, session
from orchestrator.application.rules.signals import row_at
from orchestrator.application.rules.signals_conversation import CONVERSATION
from orchestrator.application.steps import agent_tail, agent_workdir, records
from orchestrator.application.steps.agent_failure import project_values
from orchestrator.application.steps.context import (
    RunEnvironment,
    StepPorts,
    committed,
    require_workspace,
)
from orchestrator.application.use_cases import conversation_session, session_close, session_dispatch
from orchestrator.application.use_cases.instance_hold import hold_active
from orchestrator.application.use_cases.session_checks import NO_BUDGET
from orchestrator.application.use_cases.session_dispatch import SESSION_CLOSED, Turn
from orchestrator.application.use_cases.session_view import SessionTurn, turn_of
from orchestrator.application.use_cases.signal_apply import SignalPorts
from orchestrator.application.use_cases.signal_effects import TURN_RUNNING
from orchestrator.application.use_cases.spend import record_attempt_spend
from orchestrator.application.use_cases.start_attempt import INTERRUPTED
from orchestrator.application.use_cases.walk import HELD, Held
from orchestrator.application.use_cases.walk_context import context
from orchestrator.application.use_cases.writers import WriterPorts, require_run
from orchestrator.domain.entities.attempt import Attempt
from orchestrator.domain.entities.run import Run
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.errors import Conflict, Invalid, NotFound
from orchestrator.domain.ids import new_id
from orchestrator.domain.ports.engine import WorkflowEngine
from orchestrator.domain.ports.git import GitError
from orchestrator.domain.redaction import redact_all
from orchestrator.domain.statuses import TERMINAL_RUN

log = structlog.get_logger(__name__)

NO_SESSION = "no senior session open"
EMPTY_MESSAGE = "message text is empty"
REPLY = session.REPLY_FILE
RAISED = "{name}: {message}"
TURN_FAILED = "session turn failed"
COMMIT_FAILED = "session commit failed"
#: The two statuses a turn holds before it has run; one still held at the commit was cut short.
UNRUN = frozenset({"queued", "running"})

#: One Run's environment, read for the turn as the walker reads it for a row.
ReadEnvironment = Callable[[UUID], RunEnvironment | None]


@dataclass(frozen=True)
class MessagePorts:
    writers: WriterPorts
    engine: WorkflowEngine


@dataclass(frozen=True)
class TurnPorts:
    """A step's writers, the executors' ports, and the Run's environment reader."""

    writers: WriterPorts
    step: StepPorts
    read_environment: ReadEnvironment | None = None
    #: What the turn end sends `step_close` through; `None` where nothing is wired to.
    signal: SignalPorts | None = None


def post_message(ports: MessagePorts, run_id: UUID, text: str) -> SessionTurn:
    """Queue one turn on the parked row, then enqueue it (AD-23).

    On a `conversation` stop every message is queued, one after another, and a message after
    the session ended reopens it; the senior session keeps its one open turn."""
    writers = ports.writers
    with writers.uow:
        run = require_run(writers, run_id, lock=True)
        rows = writers.steps.list_for_run(run_id)
        row = row_at(rows, run.park_path)
        reopen = _reopens(run, row)
        _refuse(run, row, text, reopen)
        assert row is not None
        opened: UUID | None = None
        if reopen:
            run, opened = _reopen(writers, run, rows, row)
        attempts = writers.attempts.list_for_row(row.id)
        records = writers.records.list_for_run(run_id)
        turns = session.session_attempts(attempts, records)
        if session.turn_open(turns) and run.park_kind != CONVERSATION:
            raise Conflict(TURN_RUNNING)
        started = session.last_start_payload(records)
        attempt = Attempt(
            id=new_id(),
            run_id=run_id,
            step_run_id=row.id,
            n=max((a.n for a in attempts), default=0) + 1,
            status="queued",
            role=session.SESSION_ROLE,
            started_at=writers.clock.now(),
            message=text,
            harness=_text(started.get(session.HARNESS_KEY)),
            model=_text(started.get(session.MODEL_KEY)),
        )
        writers.attempts.add(attempt)
        writers.uow.commit()
    try:
        if opened is not None:
            ports.engine.enqueue_session_turn(run_id, opened)
        ports.engine.enqueue_session_turn(run_id, attempt.id)
    except Exception as error:
        close_turn(writers, attempt, str(error))
        raise
    return turn_of(attempt, len(turns) + 1)


def _reopens(run: Run, row: StepRun | None) -> bool:
    """A message on a `conversation` stop whose session was ended opens it again."""
    return (
        row is not None
        and run.park_kind == CONVERSATION
        and run.status == "needs_you"
        and not run.senior_session
    )


def _refuse(run: Run, row: StepRun | None, text: str, reopen: bool) -> None:
    """Every refusal, before the first write."""
    if row is None or (not session.session_open(run) and not reopen):
        raise Conflict(NO_SESSION)
    if not text.strip():
        raise Invalid(EMPTY_MESSAGE)
    if budget.exhausted(run):
        raise Conflict(NO_BUDGET)


def _reopen(
    writers: WriterPorts, run: Run, rows: Sequence[StepRun], row: StepRun
) -> tuple[Run, UUID | None]:
    opened = conversation_session.open_step_session(writers, run, rows, row)
    return require_run(writers, run.id), opened


def read_turn(ports: TurnPorts, attempt_id: UUID) -> Turn | None:
    """The turn as it is stored now, with the parked row's context around it."""
    writers = ports.writers
    with writers.uow:
        attempt = writers.attempts.get(attempt_id)
        if attempt is None:
            return None
        run = require_run(writers, attempt.run_id)
        rows = writers.steps.list_for_run(run.id)
        row = next((entry for entry in rows if entry.id == attempt.step_run_id), None)
        if row is None:
            raise NotFound(f"no step for attempt {attempt_id}")
        env = ports.read_environment(run.id) if ports.read_environment is not None else None
        step = replace(ports.step, run_env=env) if env is not None else ports.step
        ctx = replace(context(writers, step, run, row.seq, None), attempt=attempt)
        records = writers.records.list_for_run(run.id)
        turns = session.session_attempts(writers.attempts.list_for_row(row.id), records)
        scope = str(session.last_start_payload(records).get(session.SCOPE_KEY) or "")
    return Turn(ctx=ctx, run=run, turns=turns, scope=scope, rows=tuple(rows))


def run_turn(ports: TurnPorts, attempt_id: UUID) -> Held | None:
    """`session_turn`: dispatch a queued turn; interrupt one a crash left running; close
    one whose Run has under a cent left (issue #97) `no remaining budget`, undispatched.

    `HELD` while the instance is held: nothing is written and the step asks again."""
    turn = read_turn(ports, attempt_id)
    if turn is None:
        return None
    ctx = turn.ctx
    if ctx.attempt.status == "running":
        # an exit code means the harness already exited: its close is `session_commit`'s
        if ctx.attempt.exit_code is None:
            session_dispatch.interrupt(ctx, INTERRUPTED)
        return None
    if ctx.attempt.status != "queued":
        return None
    with ports.writers.uow:
        held = hold_active(ports.writers.holds, ports.writers.clock.now())
    if held:
        return HELD
    if _refused(ports, turn):
        return None
    try:
        session_dispatch.dispatch(turn)
    except Exception as error:
        log.exception(TURN_FAILED, run_id=str(turn.run.id), attempt=ctx.attempt.n)
        session_dispatch.record(ctx, status="error", output_ref=_raised(error))
    return None


def _refused(ports: TurnPorts, turn: Turn) -> bool:
    """A queued turn the Run no longer takes: its session closed, or under a cent is left."""
    ctx = turn.ctx
    if not session.session_open(turn.run):
        session_dispatch.record(ctx, status="error", output_ref=SESSION_CLOSED)
        return True
    if budget.exhausted(turn.run):
        # queued while a cent or more was left, and an earlier turn spent it since: closed
        # with the enqueue refusal's words, never run, so `session_commit` bills nothing and
        # reads no other turn's reply (issue #97)
        close_turn(ports.writers, ctx.attempt, NO_BUDGET)
        return True
    return False


def commit_turn(ports: TurnPorts, attempt_id: UUID) -> None:
    """`session_commit`: commit the trees, store the reply, close and bill the turn."""
    turn = read_turn(ports, attempt_id)
    if turn is None:
        return
    ctx, attempt = turn.ctx, turn.ctx.attempt
    # a queued turn a cancel or forced skip closed never ran: the reply file is another
    # turn's, and there is nothing to commit or bill
    if attempt.ended_at is not None and not session.dispatched(attempt):
        return
    fields = _outcome(attempt)
    # a turn killed at its start because the session closed under it did no work; its trees
    # may already be the next row's (a forced skip racing the dispatch)
    born_closed = attempt.output_ref == SESSION_CLOSED
    if session.dispatched(attempt) and turn.run.status not in TERMINAL_RUN and not born_closed:
        _guarded(turn, fields, _commit_trees)
    _guarded(turn, fields, lambda done: agent_workdir.end_shas(done.ctx))
    _guarded(turn, fields, _reply)
    finished = attempt.model_copy(update={**fields, "ended_at": ctx.ports.clock.now()})
    committed(ctx, lambda attempts: attempts.mark_finished(finished))
    agent_tail.record_facts(ctx, finished)
    if ctx.ports.spend_writes is not None:
        with ctx.ports.spend_writes() as spend_ports:
            record_attempt_spend(spend_ports, turn.run, finished, None, locked=True)
    if turn.run.park_kind == CONVERSATION or session.merge_session(turn.run):
        session_close.after_turn(ports, attempt_id)


def _outcome(attempt: Attempt) -> dict[str, Any]:
    """The status the close writes in the same write as the reply and `ended_at`: the
    harness's exit, or `error` for a turn cut short before it exited."""
    if attempt.status not in UNRUN:
        return {}
    if attempt.status == "running" and attempt.exit_code is not None:
        exited = attempt.exit_code == 0 and attempt.output_ref != SESSION_CLOSED
        return {"status": "done" if exited else "error"}
    return {"status": "error", "output_ref": attempt.output_ref or INTERRUPTED}


def _guarded(turn: Turn, fields: dict[str, Any], part: Callable[[Turn], dict[str, Any]]) -> None:
    """One part of the close, whose failure is named on the turn and changes no status: a
    turn that finished keeps what it reached, and the parts after it still run."""
    try:
        fields.update(part(turn))
    except Exception as error:
        log.exception(COMMIT_FAILED, run_id=str(turn.run.id), attempt=turn.ctx.attempt.n)
        fields.setdefault("output_ref", turn.ctx.attempt.output_ref or _raised(error))


def _commit_trees(turn: Turn) -> dict[str, Any]:
    """Each tree's `session: turn {k}` commit; git's refusal makes the turn `error`."""
    message = session.TURN_MESSAGE.format(k=session.turn_number(turn.turns, turn.ctx.attempt))
    try:
        made = session_dispatch.session_sweep(turn.ctx, message)
    except GitError as error:
        return {"status": "error", "output_ref": session_dispatch.git_words(error)}
    records.note_commits(turn.ctx, made, "session")
    return {}


def _reply(turn: Turn) -> dict[str, Any]:
    """The reply file, decoded whatever bytes the senior wrote; a link is not followed.
    The Project's values are redacted before the cap, so the cap never leaves part of one
    (AD-34, issue #163)."""
    workspace = require_workspace(turn.ctx, str(agent_workdir.tree(turn.ctx)))
    text = None if workspace.is_link(REPLY) else workspace.read_lenient(REPLY)
    if text is not None:
        text = redact_all(text, project_values(turn.ctx))
    return {"reply": session.capped(text)}


def close_turn(writers: WriterPorts, attempt: Attempt, reason: str) -> None:
    with writers.uow:
        closed = attempt.model_copy(
            update={"status": "error", "output_ref": reason, "ended_at": writers.clock.now()}
        )
        writers.attempts.mark_finished(closed)
        writers.uow.commit()


def _raised(error: Exception) -> str:
    return RAISED.format(name=type(error).__name__, message=error)


def _text(value: object) -> str | None:
    return str(value) if value else None
