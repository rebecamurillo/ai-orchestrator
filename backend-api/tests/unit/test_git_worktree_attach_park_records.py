"""`application/steps/git_worktree.py`: an attach row that parks diverged still records the
worktree it opened (issue #5).

`cancel` and `worktree_gc` remove only what `run.worktrees` names, so a fresh checkout that
parks `push_rejected` at its catch-up must hand back the entry, or the worktree outlives
the Run.
"""

from __future__ import annotations

from orchestrator.application.steps import ATTACH_MODE
from orchestrator.application.steps.git_worktree import KIND, GitWorktreeExecutor
from orchestrator.domain.ports.git import GitError
from tests.unit.fakes.git import FakeGit
from tests.unit.step_fixtures import BRANCH, DEFAULT_BRANCH, WORKTREE, a_context, a_row

RESOLVED = {"base": DEFAULT_BRANCH, "branch": BRANCH, "timeout_min": 5, "mode": ATTACH_MODE}


def test_a_fresh_attach_checkout_that_parks_diverged_records_its_worktree() -> None:
    diverged = GitError(command="git merge --ff-only", exit_code=128, output="fatal: diverged")
    git = FakeGit(base_exists=[True], branch_exists=[True], sync=[diverged])
    row = a_row(kind=KIND, with_resolved=dict(RESOLVED))

    result = GitWorktreeExecutor().execute(a_context(row, git=git))

    assert result.park is not None
    assert result.run_updates is not None
    assert result.run_updates.worktree_path == WORKTREE
    assert result.run_updates.worktrees is not None
    entries = [
        (entry.branch, entry.path, entry.created_branch) for entry in result.run_updates.worktrees
    ]
    assert entries == [(BRANCH, WORKTREE, False)]
