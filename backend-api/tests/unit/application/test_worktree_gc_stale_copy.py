"""The worktree sweep writes only `worktrees_removed`, over the Run read under its lock
(issue #168, item 4).

Issue #168 (2027-01-02), follow-up of #145: a column another writer changes while the sweep
does its git and file work (here `last_opened_at`, written when the Operator opens the Run)
survives the sweep's write.
"""

from __future__ import annotations

from datetime import timedelta
from pathlib import Path

from orchestrator.application.jobs.worktree_gc import run_worktree_gc
from tests.unit.application.test_jobs_worktree_gc import (
    NOW,
    a_logs_workspace,
    a_ports,
    a_run,
    an_environment,
)
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.runs import FakeRunRepository

OPENED_AT = NOW - timedelta(minutes=5)


def test_a_column_written_during_the_sweep_survives_the_worktrees_removed_write() -> None:
    run = a_run()
    runs = FakeRunRepository([run])
    git = FakeGit()
    remove_worktree = git.remove_worktree

    def concurrent_open(base: Path, path: Path) -> None:
        remove_worktree(base, path)
        runs.runs[run.id] = runs.runs[run.id].model_copy(update={"last_opened_at": OPENED_AT})

    git.remove_worktree = concurrent_open  # type: ignore[method-assign]
    ports = a_ports(runs, git, a_logs_workspace(), known={run.id: an_environment(run.id)})

    swept = run_worktree_gc(ports)

    assert swept == [run.id]
    assert runs.runs[run.id].last_opened_at == OPENED_AT
    assert runs.runs[run.id].worktrees_removed is True
    assert ("get_for_update", run.id) in runs.calls
