"""Four git kinds name a timeout in their reason, as `git.submodule` does (issue #108).

A git command that runs past the adapter's limit raises a `GitError` with `timeout_seconds`
set. `git.submodule` already says `… timed out after {seconds} s`; the four other kinds read
the same event as a refusal (`base clone failed`, `sync: branch diverged`, `push rejected`,
`merge conflict: …`). The park kind stays as it is (AD-13); only the sentence changes.
"""

from __future__ import annotations

from orchestrator.application.steps.context import StepContext
from orchestrator.application.steps.git_merge import FROM_KEY, GitMergeExecutor
from orchestrator.application.steps.git_merge import KIND as MERGE_KIND
from orchestrator.application.steps.git_push import KIND as PUSH_KIND
from orchestrator.application.steps.git_push import GitPushExecutor
from orchestrator.application.steps.git_sync import KIND as SYNC_KIND
from orchestrator.application.steps.git_sync import GitSyncExecutor
from orchestrator.application.steps.git_worktree import KIND as WORKTREE_KIND
from orchestrator.application.steps.git_worktree import GitWorktreeExecutor
from orchestrator.domain.ports.git import GitError
from orchestrator.domain.statuses import GateEvent
from orchestrator.domain.values import StepResult
from tests.unit.fakes.git import DEFAULT_MEMBER_BRANCH, FakeGit
from tests.unit.step_fixtures import (
    BRANCH,
    DEFAULT_BRANCH,
    a_context,
    a_row,
    a_worktree,
    an_environment,
)

SECONDS = 120
TIMEOUT_OUTPUT = f"timeout after {SECONDS} s\nReceiving objects:  42% (420/1000)"
WORKDIR = "repos/member"
FROM_BRANCH = "feat/epic-1"
REJECTION = GitError(command="git push", exit_code=1, output="! [rejected] fetch first")


def a_timeout(command: str) -> GitError:
    error = GitError(command=command, exit_code=-1, output=TIMEOUT_OUTPUT)
    error.timeout_seconds = SECONDS
    return error


def assert_timed_out(result: StepResult, ctx: StepContext, reason: str, kind: str) -> None:
    assert result.reason == reason
    assert result.status == "error"
    assert result.park is not None
    assert result.park.reason == result.reason
    assert result.park.kind == kind
    assert result.output_ref == TIMEOUT_OUTPUT
    lines = ctx.ports.step_log.writes[0][3]  # type: ignore[union-attr]
    assert f"  timeout after {SECONDS} s" in lines


# ── git.worktree ────────────────────────────────────────────────────────────


def a_worktree_context(git: FakeGit) -> StepContext:
    resolved = {"base": DEFAULT_BRANCH, "branch": BRANCH, "timeout_min": 5}
    return a_context(a_row(kind=WORKTREE_KIND, with_resolved=resolved), git=git)


def test_a_base_clone_that_timed_out_says_so_with_its_seconds() -> None:
    ctx = a_worktree_context(FakeGit(base_exists=[False], clone_base=[a_timeout("git clone")]))

    result = GitWorktreeExecutor().execute(ctx)

    assert_timed_out(result, ctx, "base clone timed out after 120 s", "misconfigured")


def test_a_base_fetch_that_timed_out_says_so_with_its_seconds() -> None:
    ctx = a_worktree_context(FakeGit(base_exists=[True], fetch_base=[a_timeout("git fetch")]))

    result = GitWorktreeExecutor().execute(ctx)

    assert_timed_out(result, ctx, "base clone timed out after 120 s", "misconfigured")


def test_a_worktree_add_that_timed_out_says_so_with_its_seconds() -> None:
    git = FakeGit(
        base_exists=[True], branch_exists=[False], worktree_add=[a_timeout("git worktree add")]
    )
    ctx = a_worktree_context(git)

    result = GitWorktreeExecutor().execute(ctx)

    assert_timed_out(result, ctx, "worktree open timed out after 120 s", "misconfigured")


# ── git.sync ────────────────────────────────────────────────────────────────


def test_a_sync_that_timed_out_says_so_with_its_seconds() -> None:
    row = a_row(kind=SYNC_KIND, with_resolved={"timeout_min": 5}, path="stories[0].sync")
    env = an_environment(worktrees=(a_worktree(),))
    ctx = a_context(row, git=FakeGit(sync=[a_timeout("git pull")]), env=env)

    result = GitSyncExecutor().execute(ctx)

    assert_timed_out(result, ctx, "sync timed out after 120 s", "push_rejected")


# ── git.push ────────────────────────────────────────────────────────────────


def a_push_context(
    git: FakeGit, *, resume: GateEvent | None = None, **extra: object
) -> StepContext:
    row = a_row(kind=PUSH_KIND, with_resolved={"branch": BRANCH, **extra}, path="push")
    env = an_environment(worktrees=(a_worktree(),))
    return a_context(row, git=git, env=env, resume=resume)


def test_a_push_that_timed_out_says_so_with_its_seconds() -> None:
    ctx = a_push_context(FakeGit(push=[a_timeout("git push")]))

    result = GitPushExecutor().execute(ctx)

    assert_timed_out(result, ctx, "push timed out after 120 s", "push_rejected")


def test_a_retry_whose_sync_timed_out_says_so_with_its_seconds() -> None:
    git = FakeGit(sync=[a_timeout("git pull")])
    ctx = a_push_context(git, resume="retry")

    result = GitPushExecutor().execute(ctx)

    assert_timed_out(result, ctx, "sync timed out after 120 s", "push_rejected")
    assert git.called("push") == []


def test_a_declared_retry_whose_sync_timed_out_says_so_with_its_seconds() -> None:
    git = FakeGit(push=[REJECTION], sync=[a_timeout("git pull")])
    ctx = a_push_context(git, retry={"max": 1, "sync_first": True})

    result = GitPushExecutor().execute(ctx)

    assert_timed_out(result, ctx, "sync before retry timed out after 120 s", "push_rejected")
    assert len(git.called("push")) == 1


def test_a_workdir_push_that_timed_out_says_so_with_its_seconds() -> None:
    git = FakeGit(push=[a_timeout("git push")], submodule_default_branch=[DEFAULT_MEMBER_BRANCH])
    row = a_row(kind=PUSH_KIND, with_resolved={"branch": BRANCH, "workdir": WORKDIR}, path="push")
    ctx = a_context(row, git=git)

    result = GitPushExecutor().execute(ctx)

    assert_timed_out(result, ctx, "push timed out after 120 s", "push_rejected")


# ── git.merge ───────────────────────────────────────────────────────────────


def test_a_merge_that_timed_out_says_so_with_its_seconds_and_both_branches() -> None:
    row = a_row(
        kind=MERGE_KIND, with_resolved={FROM_KEY: FROM_BRANCH, "timeout_min": 5}, path="merge"
    )
    env = an_environment(worktrees=(a_worktree(),))
    ctx = a_context(row, git=FakeGit(merge=[a_timeout("git merge --no-ff")]), env=env)

    result = GitMergeExecutor().execute(ctx)

    assert_timed_out(
        result,
        ctx,
        f"merge timed out after 120 s: {FROM_BRANCH} into {BRANCH}",
        "merge_conflict",
    )
