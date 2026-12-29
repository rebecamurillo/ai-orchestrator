"""`application/steps/git_worktree.py`: an attach row's branch is at its origin head (issue #5).

AD-7 asks `git.worktree` with `mode: attach` for the declared branch "at its origin head".
Whether the worktree is reused or freshly checked out, a branch the row did not create is
brought to `origin/{branch}` through `Git.sync`; a branch that cannot be fast-forwarded parks
`push_rejected` with the reason `git.sync` and `git.push` already use, before any later row
reads or commits on the stale head. A branch the row creates has nothing on origin to catch
up to. What a real `sync` does on a diverged branch is
`tests/unit/test_subprocess_git_worktrees.py`'s.
"""

from __future__ import annotations

from pathlib import Path

from orchestrator.application.steps import ATTACH_MODE
from orchestrator.application.steps.git_sync import DIVERGED
from orchestrator.application.steps.git_worktree import KIND, GitWorktreeExecutor
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.ports.git import GitError
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.workspace import FakeWorkspace
from tests.unit.step_fixtures import (
    BRANCH,
    DEFAULT_BRANCH,
    WORKTREE,
    a_context,
    a_row,
    a_worktree,
    an_environment,
)

RESOLVED = {"base": DEFAULT_BRANCH, "branch": BRANCH, "timeout_min": 5, "mode": ATTACH_MODE}

#: A `FakeWorkspace` whose root answers `exists(".")`: the worktree is already there.
PRESENT = {".": ""}

NOT_FAST_FORWARD = "fatal: Not possible to fast-forward"


def an_attach_row() -> StepRun:
    return a_row(kind=KIND, with_resolved=dict(RESOLVED))


def a_diverged_sync() -> GitError:
    return GitError(command="git merge --ff-only", exit_code=128, output=NOT_FAST_FORWARD)


def test_a_reused_attach_worktree_is_brought_to_its_origin_head() -> None:
    git = FakeGit(base_exists=[True], status=[""])
    context = a_context(
        an_attach_row(),
        git=git,
        workspace=FakeWorkspace(files=dict(PRESENT)),
        env=an_environment(worktrees=(a_worktree(created_branch=False),)),
    )

    GitWorktreeExecutor().execute(context)

    assert git.called("sync") == [(Path(WORKTREE), BRANCH)]


def test_a_reused_attach_worktree_that_cannot_fast_forward_parks_diverged() -> None:
    git = FakeGit(base_exists=[True], status=[""], sync=[a_diverged_sync()])
    context = a_context(
        an_attach_row(),
        git=git,
        workspace=FakeWorkspace(files=dict(PRESENT)),
        env=an_environment(worktrees=(a_worktree(created_branch=False),)),
    )

    result = GitWorktreeExecutor().execute(context)

    assert result.status == "error"
    assert result.reason == DIVERGED
    assert result.park is not None
    assert result.park.kind == "push_rejected"
    assert result.park.reason == DIVERGED
    assert result.output_ref == NOT_FAST_FORWARD


def test_a_fresh_attach_checkout_of_an_existing_branch_is_brought_to_its_origin_head() -> None:
    git = FakeGit(base_exists=[True], branch_exists=[True])

    GitWorktreeExecutor().execute(a_context(an_attach_row(), git=git))

    assert git.called("sync") == [(Path(WORKTREE), BRANCH)]


def test_a_fresh_attach_checkout_of_a_diverged_branch_parks_diverged() -> None:
    git = FakeGit(base_exists=[True], branch_exists=[True], sync=[a_diverged_sync()])

    result = GitWorktreeExecutor().execute(a_context(an_attach_row(), git=git))

    assert result.status == "error"
    assert result.reason == DIVERGED
    assert result.park is not None
    assert result.park.kind == "push_rejected"
    assert result.output_ref == NOT_FAST_FORWARD


def test_an_attach_branch_the_row_creates_is_not_synced() -> None:
    git = FakeGit(base_exists=[True], branch_exists=[False])

    result = GitWorktreeExecutor().execute(a_context(an_attach_row(), git=git))

    assert result.status == "done"
    assert git.called("sync") == []
