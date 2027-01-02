"""A Run that moves on during a fire, at the threshold, is not resumed (issue #168, item 1).

Issue #168 (2027-01-02), follow-up of #145: when the locked re-read shows the Run is no longer
polled, the threshold path writes no `end_sha` and sends no `terminal_resume`; and a refusal
for one Run never stops the poll of the other Runs in the same fire.
"""

from __future__ import annotations

from datetime import timedelta
from pathlib import Path
from typing import Any

from orchestrator.application.jobs.terminal_poll import TerminalPollPorts, run_terminal_poll
from orchestrator.domain.ports.workspace import Workspace
from tests.unit.application.test_terminal_poll import (
    BUILD,
    DONE_FILE,
    HEAD,
    START_SHA,
    STORY_PATH,
    WORKTREE,
    a_parked_world,
)
from tests.unit.application.writer_fixtures import World
from tests.unit.fakes.clock import EPOCH
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.workspace import FakeWorkspace

OTHER_WORKTREE = "/work/acme/orchestrator/wt/epics-2"
CANCELLED: dict[str, Any] = {"status": "cancelled", "terminal_session": False}


def test_a_run_cancelled_mid_fire_at_the_threshold_is_neither_resumed_nor_given_an_end_sha() -> (
    None
):
    world = a_parked_world(clean_polls=1)
    workspace = FakeWorkspace(WORKTREE, {STORY_PATH: DONE_FILE})

    def moving_workspace(_root: str | None) -> Workspace:
        stored = world.stored_run()
        world.ports.runs.runs[world.run.id] = stored.model_copy(update=CANCELLED)  # type: ignore[attr-defined]
        return workspace

    ports = TerminalPollPorts(
        signal=world.signal_ports,
        git=FakeGit(status=[""], head_sha=[HEAD]),
        workspace=moving_workspace,
    )

    resumed = run_terminal_poll(ports)

    assert resumed == []
    assert world.stored_run().status == "cancelled"
    assert "terminal_resume" not in world.events()
    assert [attempt.end_sha for attempt in world.attempts_of(BUILD)] == [None]
    assert world.attempts_of(BUILD)[0].start_sha == START_SHA


def _merge_into(target: World, other: World) -> World:
    """Store `other`'s Run, rows and attempts in `target`'s repositories: one fire, two Runs."""
    rows = other.ports.steps.list_for_run(other.run.id)
    attempts = [a for row in rows for a in other.ports.attempts.list_for_row(row.id)]
    target.ports.runs.add(other.run)
    target.ports.steps.add_many(rows)
    for attempt in attempts:
        target.ports.attempts.add(attempt)
    return World(run=other.run, ports=target.ports, engine=target.engine, clock=target.clock)


def test_a_refusal_for_one_run_does_not_stop_the_poll_of_the_next_run_in_the_fire() -> None:
    second = a_parked_world(clean_polls=1)
    # listed first: the fake lists newest first, as the adapter does
    first = _merge_into(
        second,
        a_parked_world(
            clean_polls=1,
            worktree_path=OTHER_WORKTREE,
            created_at=EPOCH + timedelta(minutes=1),
        ),
    )
    workspaces = {
        WORKTREE: FakeWorkspace(WORKTREE, {STORY_PATH: DONE_FILE}),
        OTHER_WORKTREE: FakeWorkspace(OTHER_WORKTREE, {STORY_PATH: DONE_FILE}),
    }
    git = FakeGit(status=[""], head_sha=[HEAD])
    head_sha = git.head_sha

    def cancelled_before_the_signal(path: Path) -> str | None:
        # HEAD is read before the locked write (issue #172, 2027-01-02): the locked re-read
        # sees the cancel and writes nothing; a refusal by `signal_run` itself is covered in
        # `test_terminal_poll_refusal_after_commit.py`
        if path == Path(OTHER_WORKTREE):
            stored = first.stored_run()
            first.ports.runs.runs[first.run.id] = stored.model_copy(update=CANCELLED)  # type: ignore[attr-defined]
        return head_sha(path)

    git.head_sha = cancelled_before_the_signal  # type: ignore[method-assign]
    ports = TerminalPollPorts(
        signal=second.signal_ports,
        git=git,
        workspace=lambda root: workspaces[root or ""],
    )

    resumed = run_terminal_poll(ports)

    assert resumed == [second.run.id]
    assert first.stored_run().status == "cancelled"
    assert second.stored_run().status == "running"
