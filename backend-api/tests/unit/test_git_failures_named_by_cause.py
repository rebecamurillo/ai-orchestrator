"""A git failure is named by what git reported, not by one fixed cause per kind (#135).

Issue #135, the lead's decision of 2027-01-01: `sync: branch diverged` only for a refused
fast-forward, `push rejected…` only when the remote rejected, `merge conflict` and park
`merge_conflict` only with unmerged paths, `base clone failed` only for the clone. Any other
failure quotes git's last output line. No park kind is added: sync and push keep
`push_rejected`, a merge that did not conflict parks `misconfigured`.
"""

from __future__ import annotations

from orchestrator.application.steps import ATTACH_MODE
from orchestrator.application.steps.git_merge import FROM_KEY, GitMergeExecutor
from orchestrator.application.steps.git_merge import KIND as MERGE_KIND
from orchestrator.application.steps.git_push import KIND as PUSH_KIND
from orchestrator.application.steps.git_push import GitPushExecutor
from orchestrator.application.steps.git_sync import KIND as SYNC_KIND
from orchestrator.application.steps.git_sync import GitSyncExecutor
from orchestrator.application.steps.git_worktree import KIND as WORKTREE_KIND
from orchestrator.application.steps.git_worktree import GitWorktreeExecutor
from orchestrator.domain.ports.git import GitError
from tests.unit.fakes.git import FakeGit
from tests.unit.step_fixtures import (
    BRANCH,
    DEFAULT_BRANCH,
    a_context,
    a_row,
    a_worktree,
    an_environment,
)

AUTH_FAILED = "remote: Invalid username or token.\nfatal: Authentication failed"
NO_HOST = (
    "fatal: unable to access 'https://example.invalid/acme/widgets.git/': Could not resolve host"
)
NO_REMOTE_REF = "fatal: couldn't find remote ref feat/epic-1"
FROM_BRANCH = "feat/epic-1"
SECONDS = 120


def an_env() -> object:
    return an_environment(worktrees=(a_worktree(),))


# ── git.sync and the retry sync of git.push ─────────────────────────────────


def test_a_sync_whose_fetch_failed_on_authentication_says_sync_failed_with_gits_line() -> None:
    git = FakeGit(sync=[GitError(command="git fetch", exit_code=128, output=AUTH_FAILED)])
    row = a_row(kind=SYNC_KIND, with_resolved={"timeout_min": 5}, path="stories[0].sync")

    result = GitSyncExecutor().execute(a_context(row, git=git, env=an_env()))

    assert result.status == "error"
    assert result.park is not None
    assert result.park.kind == "push_rejected"
    assert result.park.reason == "sync failed: fatal: Authentication failed"
    assert result.output_ref == AUTH_FAILED


def test_a_retry_sync_of_a_push_that_failed_on_authentication_says_sync_failed() -> None:
    git = FakeGit(sync=[GitError(command="git fetch", exit_code=128, output=AUTH_FAILED)])
    row = a_row(kind=PUSH_KIND, with_resolved={"branch": BRANCH}, path="push")

    result = GitPushExecutor().execute(a_context(row, git=git, env=an_env(), resume="retry"))

    assert result.park is not None
    assert result.park.kind == "push_rejected"
    assert result.park.reason == "sync failed: fatal: Authentication failed"
    assert git.called("push") == []


# ── git.push ────────────────────────────────────────────────────────────────


def test_a_push_no_remote_refused_says_push_failed_with_gits_line() -> None:
    git = FakeGit(push=[GitError(command="git push", exit_code=128, output=NO_HOST)])
    row = a_row(kind=PUSH_KIND, with_resolved={"branch": BRANCH}, path="push")

    result = GitPushExecutor().execute(a_context(row, git=git, env=an_env()))

    assert result.status == "error"
    assert result.park is not None
    assert result.park.kind == "push_rejected"
    assert result.park.reason == f"push failed: {NO_HOST}"
    assert result.output_ref == NO_HOST


# ── git.merge ───────────────────────────────────────────────────────────────


def test_a_merge_that_failed_with_no_unmerged_path_parks_misconfigured_merge_failed() -> None:
    git = FakeGit(merge=[GitError(command="git fetch", exit_code=128, output=NO_REMOTE_REF)])
    row = a_row(kind=MERGE_KIND, with_resolved={FROM_KEY: FROM_BRANCH, "timeout_min": 5})

    result = GitMergeExecutor().execute(a_context(row, git=git, env=an_env()))

    assert result.status == "error"
    assert result.park is not None
    assert result.park.kind == "misconfigured"
    assert result.park.reason == f"merge failed: {NO_REMOTE_REF}"
    assert result.output_ref == NO_REMOTE_REF


# ── git.worktree ────────────────────────────────────────────────────────────


def test_a_failed_fetch_of_an_existing_base_clone_says_base_fetch_failed() -> None:
    error = GitError(command="git fetch", exit_code=128, output=AUTH_FAILED)
    git = FakeGit(base_exists=[True], fetch_base=[error])
    resolved = {"base": DEFAULT_BRANCH, "branch": BRANCH, "timeout_min": 5}

    result = GitWorktreeExecutor().execute(
        a_context(a_row(kind=WORKTREE_KIND, with_resolved=resolved), git=git)
    )

    assert result.status == "error"
    assert result.park is not None
    assert result.park.kind == "misconfigured"
    assert result.reason == "base fetch failed"
    assert result.output_ref == AUTH_FAILED


def test_an_attach_catch_up_that_timed_out_says_so_in_its_done_reason() -> None:
    timed_out = GitError(command="git fetch", exit_code=-1, output=f"timeout after {SECONDS} s")
    timed_out.timeout_seconds = SECONDS
    git = FakeGit(base_exists=[True], branch_exists=[True], sync=[timed_out])
    resolved = {"base": DEFAULT_BRANCH, "branch": BRANCH, "timeout_min": 5, "mode": ATTACH_MODE}

    result = GitWorktreeExecutor().execute(
        a_context(a_row(kind=WORKTREE_KIND, with_resolved=resolved), git=git)
    )

    assert result.status == "done"
    assert result.park is None
    assert result.reason is not None
    assert f"timed out after {SECONDS} s" in result.reason
