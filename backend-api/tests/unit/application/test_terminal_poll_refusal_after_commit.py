"""A `signal_run` refusal for one Run never stops the poll of the next Run (issue #172).

Issue #172 (2027-01-02): HEAD is now read before the locked threshold write, so a cancel that
lands while HEAD is read is caught by that write and never reaches `signal_run`. Only a cancel
that lands after the locked commit is refused by `signal_run` itself; this keeps the
"the other Runs in the fire still run" guarantee of #168 asserted on that path.
"""

from __future__ import annotations

from datetime import timedelta

import pytest

from orchestrator.application.jobs.terminal_poll import TerminalPollPorts, run_terminal_poll
from tests.unit.application.test_terminal_poll import (
    BUILD,
    DONE_FILE,
    HEAD,
    STORY_PATH,
    WORKTREE,
    a_parked_world,
)
from tests.unit.application.test_terminal_poll_cancelled_at_threshold import (
    CANCELLED,
    OTHER_WORKTREE,
    _merge_into,
)
from tests.unit.fakes.clock import EPOCH
from tests.unit.fakes.db import FakeUnitOfWork
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.workspace import FakeWorkspace


def test_a_signal_run_refusal_after_the_locked_commit_does_not_stop_the_next_run(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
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
    uow = second.ports.uow
    assert isinstance(uow, FakeUnitOfWork)
    commit = uow.commit
    cancelled = False

    def commit_then_cancel_the_first() -> None:
        nonlocal cancelled
        commit()
        if not cancelled:
            # the fire's first commit is the first Run's locked threshold write
            cancelled = True
            stored = first.stored_run()
            first.ports.runs.runs[first.run.id] = stored.model_copy(update=CANCELLED)  # type: ignore[attr-defined]

    monkeypatch.setattr(uow, "commit", commit_then_cancel_the_first)
    workspaces = {
        WORKTREE: FakeWorkspace(WORKTREE, {STORY_PATH: DONE_FILE}),
        OTHER_WORKTREE: FakeWorkspace(OTHER_WORKTREE, {STORY_PATH: DONE_FILE}),
    }
    ports = TerminalPollPorts(
        signal=second.signal_ports,
        git=FakeGit(status=[""], head_sha=[HEAD]),
        workspace=lambda root: workspaces[root or ""],
    )

    resumed = run_terminal_poll(ports)

    assert cancelled
    assert resumed == [second.run.id]
    assert first.stored_run().status == "cancelled"
    assert second.stored_run().status == "running"
    # the first Run's end_sha was written under the lock, before the cancel landed
    assert [a.end_sha for a in first.attempts_of(BUILD)] == [HEAD]
    assert [a.end_sha for a in second.attempts_of(BUILD)] == [HEAD]
