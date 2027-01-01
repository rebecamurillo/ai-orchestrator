"""`application/steps/git_worktree.py`: the leftovers a `wip:` commit would not keep safely
(issue #142, review of PR #155, 2027-01-01).

Two more cases keep today's `worktree dirty` stop, beside the merge, the anchor and the failed
commit the PR already covers:

- **a rebase in progress, or a detached HEAD.** `add -A` + `commit` succeeds on a detached
  HEAD, the branch does not move, and `git.push` pushes the branch name: the leftover and
  everything the next Run does after it would never reach the origin. A cherry-pick or a
  revert in progress is completed on the branch by that commit, so it is kept as before.
- **a leftover that changes an existing test `test_globs` matches.** The checkout row is in
  no frame, so no frozen test file is in its anchor set, and no later check reads an
  uncommitted edit swept into the `wip:` commit (hard rule 1). A new untracked test is free.
"""

from __future__ import annotations

from pathlib import Path

from orchestrator.application.steps.git_worktree import (
    DIRTY,
    KIND,
    REUSED,
    GitWorktreeExecutor,
)
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.ports.git_commit_blocker import DETACHED_HEAD, REBASE_IN_PROGRESS
from orchestrator.domain.values import StepResult
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.workspace import FakeWorkspace
from tests.unit.step_fixtures import (
    BRANCH,
    DEFAULT_BRANCH,
    WORKTREE,
    a_context,
    a_row,
    an_environment,
)

RESOLVED = {"base": DEFAULT_BRANCH, "branch": BRANCH, "timeout_min": 5}
PRESENT = {".": ""}
GLOBS = ("tests/**/test_*.py",)


def a_worktree_row() -> StepRun:
    return a_row(kind=KIND, with_resolved=dict(RESOLVED))


def run(git: FakeGit, globs: tuple[str, ...] = GLOBS) -> StepResult:
    context = a_context(
        a_worktree_row(),
        git=git,
        workspace=FakeWorkspace(files=dict(PRESENT)),
        env=an_environment(test_globs=globs),
    )
    return GitWorktreeExecutor().execute(context)


def assert_dirty_stop(result: StepResult, git: FakeGit, cause: str) -> None:
    assert result.status == "error"
    assert result.park is not None
    assert result.park.kind == "misconfigured"
    assert result.reason == f"{DIRTY.format(path=WORKTREE)} · {cause}"
    assert result.park.reason == result.reason
    assert git.called("stage") == []
    assert git.called("commit") == []


def assert_committed(result: StepResult, git: FakeGit, n: int) -> None:
    assert result.status == "done", result.reason
    assert result.park is None
    assert result.reason == f"{REUSED} · leftover committed ({n} files)"
    assert git.called("stage") == [(Path(WORKTREE), None)]
    assert len(git.called("commit")) == 1


# ── fix 1: a rebase in progress, a detached HEAD ────────────────────────────


def test_a_rebase_in_progress_keeps_the_stop_and_commits_nothing() -> None:
    """The reviewer's case: a resolved rebase conflict is `M ` with no `UU` and no MERGE_HEAD."""
    git = FakeGit(base_exists=[True], status=["M  f.txt\n"], commit_blocker=[REBASE_IN_PROGRESS])

    result = run(git)

    assert_dirty_stop(result, git, "a rebase is in progress")
    assert git.called("commit_blocker") == [(Path(WORKTREE),)]


def test_a_detached_head_keeps_the_stop_and_commits_nothing() -> None:
    git = FakeGit(base_exists=[True], status=["?? notes.txt\n"], commit_blocker=[DETACHED_HEAD])

    result = run(git)

    assert_dirty_stop(result, git, "HEAD is detached")


def test_a_cherry_pick_in_progress_on_the_branch_is_committed_as_before() -> None:
    """A cherry-pick or a revert is not a blocker: the commit completes it on the branch."""
    git = FakeGit(base_exists=[True], status=["M  f.txt\n"], commit_blocker=[None])

    result = run(git)

    assert_committed(result, git, 1)


# ── fix 2: a leftover that changes an existing protected test ───────────────


def test_a_modified_tracked_test_keeps_the_stop_naming_it() -> None:
    git = FakeGit(base_exists=[True], status=[" M tests/unit/test_a.py\n?? notes.txt\n"])

    result = run(git)

    assert_dirty_stop(result, git, "existing test changed: tests/unit/test_a.py")


def test_a_deleted_tracked_test_keeps_the_stop() -> None:
    git = FakeGit(base_exists=[True], status=[" D tests/unit/test_a.py\n"])

    result = run(git)

    assert_dirty_stop(result, git, "existing test changed: tests/unit/test_a.py")


def test_a_test_renamed_away_keeps_the_stop_naming_its_old_path() -> None:
    git = FakeGit(base_exists=[True], status=["R  tests/unit/test_a.py -> src/a.py\n"])

    result = run(git)

    assert_dirty_stop(result, git, "existing test changed: tests/unit/test_a.py")


def test_a_file_renamed_onto_a_test_path_keeps_the_stop_naming_its_new_path() -> None:
    git = FakeGit(base_exists=[True], status=["R  src/a.py -> tests/unit/test_a.py\n"])

    result = run(git)

    assert_dirty_stop(result, git, "existing test changed: tests/unit/test_a.py")


def test_a_modified_test_whose_path_holds_a_space_is_matched_unquoted() -> None:
    """Issue #130: git quotes a path with a space; `porcelain.entry` unquotes it."""
    git = FakeGit(base_exists=[True], status=[' M "tests/unit/test_a b.py"\n'])

    result = run(git)

    assert_dirty_stop(result, git, "existing test changed: tests/unit/test_a b.py")


def test_a_new_untracked_test_is_committed() -> None:
    git = FakeGit(base_exists=[True], status=["?? tests/unit/test_new.py\n"])

    result = run(git)

    assert_committed(result, git, 1)


def test_a_new_test_added_to_the_index_is_committed() -> None:
    git = FakeGit(base_exists=[True], status=["A  tests/unit/test_new.py\n"])

    result = run(git)

    assert_committed(result, git, 1)


def test_a_modified_file_no_glob_matches_is_committed() -> None:
    git = FakeGit(base_exists=[True], status=[" M src/a.py\n"])

    result = run(git)

    assert_committed(result, git, 1)


def test_with_no_test_globs_a_modified_test_is_committed_as_the_pr_does() -> None:
    git = FakeGit(base_exists=[True], status=[" M tests/unit/test_a.py\n"])

    result = run(git, globs=())

    assert_committed(result, git, 1)
