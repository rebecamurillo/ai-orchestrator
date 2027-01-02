"""`apply_step_result` (SPEC CAP-5): every completion transition, in one unit of work (AD-8).

The walker calls this with whatever the executor returned, and this module decides what that
means for the Attempt, the row, the successor and the Run — the executor decides nothing.
The order is AD-8's and it matters, because each step can change what the next one sees:

0. **Apply the result's `run_updates`.** `git.worktree`, `git.push` and `pr.link` change the
   Run itself — `worktree_path`, `worktrees[]`, `compare_urls[]` (AD-14) — and AD-8 gives an
   executor no way to write one. It returns the values and they are written here, first, in
   the same unit of work: the next row's environment is read after this commits, and
   `cancel` needs the worktree recorded even when the row that made it then failed.
1. **Close the Attempt.** `ended_at`, the status the row reached through it, `output_ref`,
   and `log_path` when the result names one — the spine puts that column on every row's
   attempt, and a kind that starts a process has no `AttemptRepository` to write it with.
   `exit_code`, `session_id` and the usage columns are not written here: `StepResult`
   carries none of them, and AD-8 has the `agent` executor record them through
   `AttemptRepository.mark_finished` the moment the harness exits, so a restart finds them.
2. **Write the row**: `result.status` through `step_transition`, `reason` beside it.
   `StepResult.gate` is deliberately not written back: the row's gate is what the planner
   recorded before the Run started (AD-7), and a completion is not allowed to re-decide how
   the step's success is judged.
3. **Route.** A redispatch goes back (bounded, AD-9); a `park` stops the Run for the
   Operator; a `retry` re-queues *this* row, counted and recorded (AD-9, FR-16); a
   finished row queues its successor, or ends the Run when it has none; an
   `error` row is routed by its own `on_fail` — `fail` ends the Run `failed`, `continue`
   queues the successor exactly as a finished row does, and `escalate` (the action the DSL
   gives a row that declared none) writes nothing here, because an executor that escalates
   returns the `Park` that says why. A Run left with no runnable row is the walker's own
   `close_run` to report (`use_cases/walk.py`), not a silent stall.

Two rules are worth stating on their own:

**A cancelled Run absorbs a late result.** If the Run is not `running` when the result
arrives, nothing is written at all and one line is logged. The walker's step may well have
been mid-flight when `signal_run` cancelled the Run; the alternative — writing to a
terminal Run — is exactly the double write AD-8 exists to prevent.

**The successor walk reads through `skipped` rows** (AD-8: a row is queued when its predecessor
is "done *or skipped*"). The walk stops at the first non-`planned`/non-`skipped` row — already
past `planned`, owned by the walker's re-walk after a redispatch.

`after_route(run, row, result)` is Epic 5's seam: the budget rule's second gate record and
the `park_kind = budget` rewrite hang there. Nothing in Epic 4 passes it.

**5.9's trigger:** `record_trajectory` runs in the same UoW when a Story frame's commit-guard
row reaches `done`; idempotent on `(run_id, frame)` (AD-19, AD-6).
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any
from uuid import UUID

import structlog

from orchestrator.application.rules import session, signals
from orchestrator.application.rules.frames import rows_after
from orchestrator.application.steps import COMMIT_KIND
from orchestrator.application.templates.plan_model import ON_FAIL_KEY
from orchestrator.application.use_cases import apply_redispatch
from orchestrator.application.use_cases.apply_consult import apply_consult, attempt_status
from orchestrator.application.use_cases.conversation_session import open_step_session
from orchestrator.application.use_cases.initiative_advance import enqueue_advances, record_advance
from orchestrator.application.use_cases.metric_calculations import enqueue_queued
from orchestrator.application.use_cases.pause_stop import park_before_next
from orchestrator.application.use_cases.record_trajectory import record_trajectory
from orchestrator.application.use_cases.writers import (
    FINISHED,
    Entry,
    WriterPorts,
    enqueue_dependents,
    finish_run,
    park_dependents,
    park_run,
    queue_row,
    record,
    require_row,
    require_run,
    set_row,
    set_run,
)
from orchestrator.domain.entities.attempt import Attempt
from orchestrator.domain.entities.run import Run
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.statuses import (
    InvalidTransition,
    StepEvent,
    StepStatus,
    run_transition,
    step_transition,
)
from orchestrator.domain.values import Park, RunUpdates, StepResult

log = structlog.get_logger(__name__)

#: What Epic 5 hangs the budget's own record on (AD-8). Epic 4 never passes one.
AfterRoute = Callable[[Run, StepRun, StepResult], None]

#: The status a Run has to be in for a result to mean anything.
RUNNING = "running"

#: The `on_fail` action that ends the Run rather than parking it (FR-9).
FAIL = "fail"

#: The `on_fail` action that carries on to the successor as though the row had passed
#: (AD-9). The row keeps its `error` status and its reason: what `continue` decides is
#: where the Run goes next, not whether the step succeeded.
CONTINUE = "continue"

#: The line a result arriving after `cancel` leaves, and nothing else (AD-8, FR-20).
LATE_RESULT = "late result ignored"

#: The event each reportable result status is applied as. A result reporting `planned`,
#: `queued` or `running` is not a completion at all, which is what the refusal below says.
RESULT_EVENTS: dict[StepStatus, StepEvent] = {
    "done": "done",
    "blocked": "blocked",
    "checkpoint": "checkpoint",
    "error": "error",
    "skipped": "skip",
}

#: The redispatch's three sentences, also named here: callers read the reasons this
#: writer parks with from this module.
VERIFY_FAILED = apply_redispatch.VERIFY_FAILED
REDISPATCHED = apply_redispatch.REDISPATCHED
REBASELINE_FAILED = signals.REBASELINE_FAILED

#: What it says when a Template's own `retry` fires — the reason the executor gave, and
#: which of the contract's attempts this is (AD-9: bounded, recorded, never silent).
RETRIED = "{reason} · retry {n}/{max}"


def apply_step_result(
    ports: WriterPorts,
    run_id: UUID,
    seq: int,
    result: StepResult,
    *,
    after_route: AfterRoute | None = None,
) -> None:
    """Apply one executor result to the Attempt, the row, the successor and the Run."""
    with ports.uow:
        run = require_run(ports, run_id, lock=True)
        if run.status != RUNNING:
            log.info(LATE_RESULT, run_id=str(run_id), seq=seq, status=run.status)
            return
        run = _apply_run_updates(ports, run, result)
        row = require_row(ports, run_id, seq)
        attempt = _close_attempt(ports, row, result)
        row = set_row(
            ports,
            row,
            status=step_transition(row.status, _event(result.status)),
            reason=result.reason,
        )
        _maybe_record_trajectory(ports, row)
        run = _route(ports, run, row, result, attempt)
        if after_route is not None:
            after_route(run, row, result)
        run, turn = _open_conversation(ports, run, row, result)
        if run.status == "failed":  # park dependents in same UoW (story 5-4)
            park_dependents(ports, run)
        record_advance(ports, run)
        ports.uow.commit()
    if run.status == "done":  # two-phase: commit first, enqueue after (story 5-4)
        enqueue_dependents(ports, ports.engine, run)
    if turn is not None and ports.engine is not None:
        ports.engine.enqueue_session_turn(run.id, turn)
    enqueue_advances(ports.engine, ports, run)
    enqueue_queued(ports.engine, ports.calculations, run)


def _open_conversation(
    ports: WriterPorts, run: Run, row: StepRun, result: StepResult
) -> tuple[Run, UUID | None]:
    """The Run re-read, since `after_route` may have re-parked it, and the first turn of
    the session its `conversation` park opens."""
    run = require_run(ports, run.id)
    parked = result.park is not None and session.opens_step_session(run, result.park.kind)
    if not parked or run.status != "needs_you":
        return run, None
    turn = open_step_session(ports, run, ports.steps.list_for_run(run.id), row)
    return require_run(ports, run.id), turn


def _apply_run_updates(ports: WriterPorts, run: Run, result: StepResult) -> Run:
    """The Run's own columns a result asked for, and only the ones it named (AD-8, AD-14).

    `getattr` over the fields rather than `model_dump`: the values are entities the Run
    stores as entities (`Worktree`), and dumping them here would write dictionaries into a
    `model_copy` that does not validate them back.
    """
    updates = result.run_updates
    if updates is None:
        return run
    named = {
        field: getattr(updates, field)
        for field in RunUpdates.model_fields
        if getattr(updates, field) is not None
    }
    return set_run(ports, run, **named)


def _event(status: StepStatus) -> StepEvent:
    """The step event this result status is applied as, or the refusal naming the token."""
    event = RESULT_EVENTS.get(status)
    if event is None:
        raise InvalidTransition(f"a step result cannot report {status}")
    return event


def _close_attempt(ports: WriterPorts, row: StepRun, result: StepResult) -> Attempt | None:
    """The finish half of the row's latest Attempt, or `None` for a row that never ran."""
    attempt = ports.attempts.get_latest(row.id)
    if attempt is None:
        return None
    named: dict[str, Any] = {
        "ended_at": ports.clock.now(),
        "status": attempt_status(result),
        "output_ref": result.output_ref,
    }
    # Only when named: `agent` wrote its own through `mark_finished`, and this would blank it.
    if result.log_path is not None:
        named["log_path"] = result.log_path
    if (v := result.verdict) is not None:
        named |= {"verdict_word": v.word, "verdict_fields": dict(v.fields), "verdict_text": v.text}
    closed = attempt.model_copy(update=named)
    ports.attempts.mark_finished(closed)
    return closed


def _route(
    ports: WriterPorts,
    run: Run,
    row: StepRun,
    result: StepResult,
    attempt: Attempt | None,
) -> Run:
    """Where the Run goes now: back, parked, on to the successor, done, or failed.

    A consult (AD-22) is applied first: an offer or a delivered answer requeues the row
    before `on_fail` is read, so `on_fail: fail` cannot end a Run a senior is answering.

    A result carrying both a `redispatch` and a `park` routes backwards: the brief applies
    the redispatch (c) before it reads `result.park` (d), and an exhausted redispatch has
    its own park to raise. No shipped executor returns both.
    """
    consulted = apply_consult(ports, run, row, result, attempt)
    if consulted is not None:
        return consulted
    park, went_back = result.park, False
    if result.redispatch is not None:
        park, went_back = apply_redispatch.redispatch(ports, run, row, result.redispatch, attempt)
    if park is not None:
        return _park(ports, run, row, park, attempt, payload=result.payload)
    if went_back:
        return run
    if result.retry is not None:
        _retry(ports, run, row, result, attempt)
        return run
    if row.status in FINISHED:
        return _advance(ports, run, row)
    return _on_fail(ports, run, row, result) if row.status == "error" else run


def _on_fail(ports: WriterPorts, run: Run, row: StepRun, result: StepResult) -> Run:
    """An errored row's own routing (AD-9), read off the row the planner resolved."""
    action = row.with_resolved.get(ON_FAIL_KEY)
    if action == FAIL:
        return _fail(ports, run, row, result)
    if action == CONTINUE:
        return _advance(ports, run, row)
    return run


def _retry(
    ports: WriterPorts, run: Run, row: StepRun, result: StepResult, attempt: Attempt | None
) -> None:
    """Run this row again, counted and recorded (AD-9, FR-16). No Run transition: the Run is
    still `running`, and `("error", "retry")` is the only pair the machine re-queues from —
    a result that carried a `retry` on any other status raises `InvalidTransition` here,
    which is a caller's bug rather than an outcome.

    The bound itself was already applied: the executor returned a `retry` only while the
    row's counter was below the contract's `max` (`application/rules/routing.py`), so this
    counts the attempt rather than deciding whether there is one.
    """
    retry = result.retry
    assert retry is not None  # `_route` calls this only when the result carries one
    count = row.retry_count + 1
    set_row(ports, row, status=step_transition(row.status, "retry"), retry_count=count)
    record(
        ports,
        run,
        Entry(
            event="retry_auto",
            actor="machine",
            path=row.path,
            text=RETRIED.format(reason=result.reason or "", n=count, max=retry.max),
            attempt_n=attempt.n if attempt is not None else None,
        ),
    )


def _park(  # noqa: PLR0913 — the park, the attempt it happened on and what it kept are one write
    ports: WriterPorts,
    run: Run,
    row: StepRun,
    park: Park,
    attempt: Attempt | None,
    *,
    payload: dict[str, Any],
) -> Run:
    """Stop the Run for the Operator, on this row when the park named none of its own.

    `payload` is the result's own (AD-17's hit list): the executor returns the values and
    this is where they are written, in the unit of work already open. Only the park path
    carries one — `retry_auto` and `redispatch` are records this module decides itself.
    """
    on_row = park if park.path is not None else park.model_copy(update={"path": row.path})
    # an attempt number belongs to its own row: a stop another row owns carries none
    n = attempt.n if attempt is not None and on_row.path == row.path else None
    return park_run(ports, run, on_row, n, payload)


def _advance(ports: WriterPorts, run: Run, row: StepRun) -> Run:
    """Queue the successor of a finished row, or end the Run when it has none.

    A pause requested while the row ran lands here, on the successor (AD-13).
    """
    for candidate in rows_after(ports.steps.list_for_run(run.id), row.seq):
        if candidate.status == "skipped":
            continue
        if candidate.status == "planned":
            queue_row(ports, candidate)
        return park_before_next(ports, run, candidate) if run.pause_requested else run
    return finish_run(ports, run)


def budget_second_record(ports: WriterPorts, run: Run, row: StepRun, result: StepResult) -> None:
    """Epic 5's own `after_route` (AD-8, AD-11): a routed stop that is *also* over budget
    gets a second gate record, and `run.park_kind`/`park_path`/`park_reason` are rewritten
    to `budget` on top of it.

    `set_run` rather than `park_run`: the first park already moved the Run to `needs_you`
    (`_route` ran before this), and `RUN_TRANSITIONS` has no `(needs_you, "park")` pair.
    """
    park = result.budget_park
    if park is None:
        return
    path = park.path or row.path
    updated = set_run(
        ports,
        run,
        park_kind=park.kind,
        park_path=path,
        park_reason=park.reason,
        park_seq=run.park_seq + 1,
    )
    record(ports, updated, Entry(event=park.kind, actor="machine", path=path, text=park.reason))


def _maybe_record_trajectory(ports: WriterPorts, row: StepRun) -> None:
    """5.9's own trigger: the frame's commit-guard row reaching `done` closes the Story.

    Gated on `row.kind` rather than the literal step id — `application/steps/__init__.py`'s
    own "a kind is named there or nowhere" (AD-9) — so a Template that names its commit row
    something other than `commit-guard` still triggers this correctly.
    """
    if row.kind != COMMIT_KIND or row.status != "done" or row.frame is None:
        return
    record_trajectory(
        row.run_id,
        row.frame,
        runs=ports.runs,
        steps=ports.steps,
        attempts=ports.attempts,
        gate_records=ports.records,
        git=ports.git,
        trajectories=ports.trajectories,
        clock=ports.clock,
        run_values=ports.run_values,
    )


def _fail(ports: WriterPorts, run: Run, row: StepRun, result: StepResult) -> Run:
    """`on_fail: fail`: the Run ends `failed`, and the record carries the row's reason."""
    status = run_transition(run.status, "fail")
    failed = set_run(ports, run, result.reason, status=status, ended_at=ports.clock.now())
    record(
        ports,
        failed,
        Entry(event="failed", actor="machine", path=row.path, text=result.reason or ""),
    )
    return failed
