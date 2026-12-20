"""Issue #76, 2026-12-20: a turn is never stored finished before its reply and `ended_at`.

`GET /runs/{id}/session` and the MCP `get_session` / `wait_initiative` callers poll the turn
and treat `done` (or `error`) as final. The `session_turn` step therefore records the
harness's exit with the turn still `running`; `session_commit` writes the status together
with the reply and `ended_at`, in its one `mark_finished` (AD-8 as amended for AD-23: the
turn's own steps write its status).

Every version of the turn the fake repository stores is a commit a reader could see, so the
tests record each one and assert that none is finished while its close is missing.
"""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest

from orchestrator.application.rules.session import REPLY_FILE
from orchestrator.application.use_cases.session_sweep import sweep_session_turns
from orchestrator.application.use_cases.session_turn import SESSION_CLOSED
from orchestrator.domain.entities.attempt import Attempt
from tests.unit.application.session_fixtures import WORKTREE
from tests.unit.application.session_turn_fixtures import TurnWorld, a_result, a_turn_world

REPLY = "The route is in `api/v2`."
FINISHED = frozenset({"done", "error"})


class Versions(dict[UUID, Attempt]):
    """The fake repository's storage, keeping every version written under each id."""

    def __init__(self, stored: dict[UUID, Attempt]) -> None:
        super().__init__(stored)
        self.written: list[Attempt] = []

    def __setitem__(self, key: UUID, value: Attempt) -> None:
        self.written.append(value)
        super().__setitem__(key, value)


def recorded(world: TurnWorld) -> Versions:
    attempts: Any = world.writers.attempts
    versions = Versions(attempts.attempts)
    attempts.attempts = versions
    return versions


def finished_early(versions: Versions, attempt_id: UUID) -> list[Attempt]:
    """The stored versions a reader would take for a closed turn whose close is not there."""
    return [
        version
        for version in versions.written
        if version.id == attempt_id and version.status in FINISHED and version.ended_at is None
    ]


def replying(world: TurnWorld, reply: str) -> None:
    world.harness.on_wait = lambda: world.workspace(WORKTREE).write(REPLY_FILE, reply)


@pytest.mark.parametrize("reply", [REPLY, ""])
def test_a_turn_is_stored_done_only_with_its_reply_and_end(reply: str) -> None:
    world = a_turn_world()
    replying(world, reply)
    turn = world.post()
    versions = recorded(world)

    world.run(turn.attempt_id)
    world.commit(turn.attempt_id)

    assert finished_early(versions, turn.attempt_id) == []
    # the first `done` version is the close; the spend write after it rewrites the same row
    done = next(v for v in versions.written if v.id == turn.attempt_id and v.status == "done")
    assert (done.reply, done.exit_code) == (reply, 0)
    assert done.ended_at == world.session.world.clock.now()


def test_a_failed_harness_is_stored_error_only_with_its_end() -> None:
    world = a_turn_world(results=[a_result(exit_code=3)])
    replying(world, REPLY)
    turn = world.post()
    versions = recorded(world)

    world.run(turn.attempt_id)
    world.commit(turn.attempt_id)

    assert finished_early(versions, turn.attempt_id) == []
    stored = world.attempt(turn.attempt_id)
    assert (stored.status, stored.exit_code, stored.reply) == ("error", 3, REPLY)
    assert stored.ended_at is not None


def test_a_turn_whose_session_closed_under_it_is_stored_error_only_with_its_end() -> None:
    world = a_turn_world()
    turn = world.post()
    start = world.harness.start

    def cancelled_first(**kwargs: Any) -> Any:
        world.session.send("cancel")
        return start(**kwargs)

    world.harness.start = cancelled_first  # type: ignore[method-assign]
    versions = recorded(world)

    world.run(turn.attempt_id)
    world.commit(turn.attempt_id)

    assert finished_early(versions, turn.attempt_id) == []
    stored = world.attempt(turn.attempt_id)
    assert (stored.status, stored.output_ref) == ("error", SESSION_CLOSED)
    assert stored.ended_at is not None


def test_between_the_two_steps_a_reader_sees_the_turn_still_running() -> None:
    world = a_turn_world(results=[a_result(session_id="s-new", exit_code=0)])
    replying(world, REPLY)
    turn = world.post()

    world.run(turn.attempt_id)

    stored = world.attempt(turn.attempt_id)
    assert (stored.status, stored.exit_code, stored.session_id) == ("running", 0, "s-new")
    assert (stored.reply, stored.ended_at) == ("", None)


def test_a_rerun_session_turn_step_leaves_an_exited_harness_alone() -> None:
    world = a_turn_world()
    turn = world.session.turn(1, status="running", ended_at=None, pgid=917, exit_code=0)

    world.run(turn.id)

    assert world.process.called("kill_group") == []
    assert world.attempt(turn.id) == turn
    assert world.harness.calls == []


def test_the_start_up_sweep_closes_an_exited_turn_done_with_its_reply() -> None:
    world = a_turn_world()
    turn = world.session.turn(1, status="running", ended_at=None, pgid=917, exit_code=0)
    world.workspace(WORKTREE).write(REPLY_FILE, REPLY)

    sweep_session_turns(world.ports, world.session.world.engine)

    assert world.process.called("kill_group") == []
    stored = world.attempt(turn.id)
    assert (stored.status, stored.reply) == ("done", REPLY)
    assert stored.ended_at is not None
