"""The sweep's locked re-read decides the write (issue #168, item 4).

Issue #168 (2027-01-02): a Run another sweep already flagged, or one gone, while this sweep did
its git and file work gets no second write and no second log stamp; the job still commits and
moves on.
"""

from __future__ import annotations

from pathlib import Path

from orchestrator.application.jobs.worktree_gc import run_worktree_gc
from tests.unit.application.test_jobs_worktree_gc import (
    a_logs_workspace,
    a_ports,
    a_run,
    an_attempt,
    an_environment,
)
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.runs import FakeAttemptRepository, FakeRunRepository


def test_a_run_swept_by_another_writer_meanwhile_is_not_written_or_stamped_again() -> None:
    run = a_run()
    runs = FakeRunRepository([run])
    attempts = FakeAttemptRepository([an_attempt(run)])
    git = FakeGit()
    remove_worktree = git.remove_worktree

    def concurrent_sweep(base: Path, path: Path) -> None:
        remove_worktree(base, path)
        runs.runs[run.id] = runs.runs[run.id].model_copy(update={"worktrees_removed": True})

    git.remove_worktree = concurrent_sweep  # type: ignore[method-assign]
    ports = a_ports(
        runs, git, a_logs_workspace(), known={run.id: an_environment(run.id)}, attempts=attempts
    )

    swept = run_worktree_gc(ports)

    assert swept == [run.id]
    assert ("get_for_update", run.id) in runs.calls
    assert ("update", run.id) not in runs.calls
    assert ("mark_logs_removed", run.id) not in attempts.calls
    assert ports.uow.committed  # type: ignore[attr-defined]


def test_a_run_gone_meanwhile_is_not_written() -> None:
    run = a_run()
    runs = FakeRunRepository([run])
    git = FakeGit()
    remove_worktree = git.remove_worktree

    def concurrent_delete(base: Path, path: Path) -> None:
        remove_worktree(base, path)
        del runs.runs[run.id]

    git.remove_worktree = concurrent_delete  # type: ignore[method-assign]
    ports = a_ports(runs, git, a_logs_workspace(), known={run.id: an_environment(run.id)})

    swept = run_worktree_gc(ports)

    assert swept == [run.id]
    assert ("update", run.id) not in runs.calls
    assert run.id not in runs.runs
