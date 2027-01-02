"""The threshold poll writes `end_sha` under the Run's lock, with the counter (issue #172, item 1).

Issue #172 (2027-01-02), follow-up of #168: HEAD is read before the locked unit of work, and
the parked attempt's `end_sha` is written inside it, in the same commit as the counter and only
while the Run is still `needs_you` with a terminal session. A cancel that lands before the lock
writes nothing; one that lands after the commit is refused by `signal_run`.
"""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from orchestrator.application.jobs.terminal_poll import TerminalPollPorts, run_terminal_poll
from orchestrator.application.use_cases.signal_run import signal_run
from orchestrator.domain.entities.attempt import Attempt
from orchestrator.domain.statuses import RunStatus
from tests.unit.application.test_terminal_poll import (
    BUILD,
    DONE_FILE,
    HEAD,
    STORY_PATH,
    WORKTREE,
    a_parked_world,
)
from tests.unit.application.writer_fixtures import World
from tests.unit.fakes.db import FakeUnitOfWork
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.workspace import FakeWorkspace

CANCELLED: dict[str, Any] = {"status": "cancelled", "terminal_session": False}


def _cancel(world: World) -> None:
    stored = world.stored_run()
    world.ports.runs.runs[world.run.id] = stored.model_copy(update=CANCELLED)  # type: ignore[attr-defined]


def _ports(world: World, git: FakeGit | None = None) -> TerminalPollPorts:
    workspace = FakeWorkspace(WORKTREE, {STORY_PATH: DONE_FILE})
    return TerminalPollPorts(
        signal=world.signal_ports,
        git=git or FakeGit(status=[""], head_sha=[HEAD]),
        workspace=lambda _root: workspace,
    )


def _run_status_at_each_end_sha_write(
    monkeypatch: pytest.MonkeyPatch, world: World
) -> list[RunStatus]:
    """The stored Run's status at the moment each attempt's `end_sha` is written."""
    seen: list[RunStatus] = []
    attempts = world.ports.attempts
    update = attempts.update

    def recording(attempt: Attempt) -> None:
        if attempt.end_sha is not None:
            seen.append(world.stored_run().status)
        update(attempt)

    monkeypatch.setattr(attempts, "update", recording)
    return seen


def test_a_cancel_after_the_counter_commit_finds_end_sha_already_written_under_the_lock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = a_parked_world(clean_polls=1)
    uow = world.ports.uow
    assert isinstance(uow, FakeUnitOfWork)
    commit = uow.commit
    cancelled = False

    def commit_then_cancel() -> None:
        nonlocal cancelled
        commit()
        if not cancelled:
            # the first commit of the fire is the locked threshold write: a cancel lands now
            cancelled = True
            _cancel(world)

    monkeypatch.setattr(uow, "commit", commit_then_cancel)
    statuses = _run_status_at_each_end_sha_write(monkeypatch, world)

    resumed = run_terminal_poll(_ports(world))

    assert resumed == []
    assert "terminal_resume" not in world.events()
    assert world.stored_run().status == "cancelled"
    assert statuses == ["needs_you"]


def test_a_cancel_while_head_is_read_writes_neither_the_counter_nor_end_sha() -> None:
    world = a_parked_world(clean_polls=1)
    git = FakeGit(status=[""], head_sha=[HEAD])
    head_sha = git.head_sha

    def cancelled_while_reading_head(path: Path) -> str | None:
        _cancel(world)
        return head_sha(path)

    git.head_sha = cancelled_while_reading_head  # type: ignore[method-assign]

    resumed = run_terminal_poll(_ports(world, git))

    assert resumed == []
    assert "terminal_resume" not in world.events()
    assert world.stored_run().status == "cancelled"
    assert [attempt.end_sha for attempt in world.attempts_of(BUILD)] == [None]
    assert world.stored_run().terminal_clean_polls == 1


def test_end_sha_and_the_spent_counter_are_written_in_one_commit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = a_parked_world(clean_polls=1)
    uow = world.ports.uow
    assert isinstance(uow, FakeUnitOfWork)
    commits_before_the_signal: list[int] = []

    def counting_signal_run(*args: Any, **kwargs: Any) -> Any:
        commits_before_the_signal.append(uow.calls.count("commit"))
        return signal_run(*args, **kwargs)

    monkeypatch.setattr(
        "orchestrator.application.jobs.terminal_poll.signal_run", counting_signal_run
    )

    resumed = run_terminal_poll(_ports(world))

    assert resumed == [world.run.id]
    assert [attempt.end_sha for attempt in world.attempts_of(BUILD)] == [HEAD]
    assert world.stored_run().terminal_clean_polls == 0
    assert commits_before_the_signal == [1]
