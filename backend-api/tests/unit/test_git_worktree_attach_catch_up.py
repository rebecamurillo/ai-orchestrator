"""`application/steps/git_worktree.py`: an attach row's branch is at its origin head (issue #5).

AD-7 asks `git.worktree` with `mode: attach` for the declared branch "at its origin head".
Whether the worktree is reused or freshly checked out, a branch the row did not create is
brought to `origin/{branch}` through `Git.sync`. One that cannot be fast-forwarded is left as
it is and the row is still `done`, saying so, because a build Run's per-story `git.merge` row
absorbs it. A branch the row creates, and a row without `mode: attach`, are never synced. What
a real `sync` does on a diverged branch is `tests/unit/test_subprocess_git_worktrees.py`'s.
"""

from __future__ import annotations

from pathlib import Path

from orchestrator.application.steps import ATTACH_MODE
from orchestrator.application.steps.context import StepContext
from orchestrator.application.steps.git_worktree import KIND, REUSED, GitWorktreeExecutor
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
FAST_FORWARDED = "Updating 1a2b3c4..5d6e7f8\nFast-forward"
LEFT = f"not fast-forwarded to origin/{BRANCH}, left as it is"


def an_attach_row() -> StepRun:
    return a_row(kind=KIND, with_resolved=dict(RESOLVED))


def a_diverged_sync() -> GitError:
    return GitError(command="git merge --ff-only", exit_code=128, output=NOT_FAST_FORWARD)


def a_reused_worktree_context(
    git: FakeGit, row: StepRun, *, created_branch: bool = False
) -> StepContext:
    return a_context(
        row,
        git=git,
        workspace=FakeWorkspace(files=dict(PRESENT)),
        env=an_environment(worktrees=(a_worktree(created_branch=created_branch),)),
    )


def test_a_reused_attach_worktree_is_brought_to_its_origin_head() -> None:
    git = FakeGit(base_exists=[True], status=[""])

    result = GitWorktreeExecutor().execute(a_reused_worktree_context(git, an_attach_row()))

    assert git.called("sync") == [(Path(WORKTREE), BRANCH)]
    assert result.status == "done"
    assert result.reason == REUSED


def test_a_fast_forward_of_a_reused_attach_worktree_is_in_the_step_output() -> None:
    git = FakeGit(base_exists=[True], sync=[FAST_FORWARDED])

    result = GitWorktreeExecutor().execute(a_reused_worktree_context(git, an_attach_row()))

    assert result.output_ref == FAST_FORWARDED


def test_a_reused_attach_worktree_that_cannot_fast_forward_is_left_as_it_is() -> None:
    git = FakeGit(base_exists=[True], status=[""], sync=[a_diverged_sync()])

    result = GitWorktreeExecutor().execute(a_reused_worktree_context(git, an_attach_row()))

    assert result.status == "done"
    assert result.park is None
    assert result.reason == f"{REUSED} · {LEFT}"
    assert result.output_ref == NOT_FAST_FORWARD
    assert result.run_updates is not None
    assert result.run_updates.worktree_path == WORKTREE


def test_a_fresh_attach_checkout_of_an_existing_branch_is_brought_to_its_origin_head() -> None:
    git = FakeGit(base_exists=[True], branch_exists=[True])

    GitWorktreeExecutor().execute(a_context(an_attach_row(), git=git))

    assert git.called("sync") == [(Path(WORKTREE), BRANCH)]


def test_a_fresh_attach_checkout_that_cannot_fast_forward_is_left_as_it_is() -> None:
    git = FakeGit(base_exists=[True], branch_exists=[True], sync=[a_diverged_sync()])

    result = GitWorktreeExecutor().execute(a_context(an_attach_row(), git=git))

    assert result.status == "done"
    assert result.park is None
    assert result.reason == LEFT
    assert result.output_ref == NOT_FAST_FORWARD
    assert result.run_updates is not None
    assert result.run_updates.worktree_path == WORKTREE
    assert result.run_updates.worktrees is not None
    entries = [
        (entry.branch, entry.path, entry.created_branch) for entry in result.run_updates.worktrees
    ]
    assert entries == [(BRANCH, WORKTREE, False)]


def test_an_attach_branch_the_row_creates_is_not_synced() -> None:
    git = FakeGit(base_exists=[True], branch_exists=[False])

    result = GitWorktreeExecutor().execute(a_context(an_attach_row(), git=git))

    assert result.status == "done"
    assert git.called("sync") == []


def test_a_reused_worktree_whose_branch_the_run_created_is_not_synced() -> None:
    git = FakeGit(base_exists=[True])

    result = GitWorktreeExecutor().execute(
        a_reused_worktree_context(git, an_attach_row(), created_branch=True)
    )

    assert result.status == "done"
    assert git.called("sync") == []


def test_a_row_without_attach_mode_never_syncs() -> None:
    resolved = {key: value for key, value in RESOLVED.items() if key != "mode"}
    git = FakeGit(base_exists=[True], branch_exists=[True])

    GitWorktreeExecutor().execute(a_context(a_row(kind=KIND, with_resolved=resolved), git=git))

    assert git.called("sync") == []
