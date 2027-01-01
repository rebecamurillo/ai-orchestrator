"""A git failure is named by what git reported, not by one fixed cause per kind (#135).

Issue #135, the lead's decision of 2027-01-01: `sync: branch diverged` only for a refused
fast-forward, `push rejected…` only when the remote rejected, `merge conflict` and park
`merge_conflict` only with unmerged paths, `base clone failed` only for the clone. Any other
failure quotes the output line where git names the cause (first `fatal:`, else first `error:`,
else the last line). No park kind is added: sync and push keep
`push_rejected`, a merge that did not conflict parks `misconfigured`.
"""

from __future__ import annotations

from orchestrator.application.steps import ATTACH_MODE
from orchestrator.application.steps.git_merge import FROM_KEY, GitMergeExecutor
from orchestrator.application.steps.git_merge import KIND as MERGE_KIND
from orchestrator.application.steps.git_push import KIND as PUSH_KIND
from orchestrator.application.steps.git_push import GitPushExecutor
from orchestrator.application.steps.git_sync import KIND as SYNC_KIND
from orchestrator.application.steps.git_sync import MAX_LINE, GitSyncExecutor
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


# ── which line of git's output a reason quotes ──────────────────────────────

NO_SUCH_REPO = "fatal: '/no/such/repo' does not appear to be a git repository"
MISSING_REMOTE = (
    f"{NO_SUCH_REPO}\n"
    "fatal: Could not read from remote repository.\n"
    "\n"
    "Please make sure you have the correct access rights\n"
    "and the repository exists.\n"
)
#: What git prints for a push that fails before the remote judges it: the cause first, the
#: generic "failed to push some refs" last.
BAD_REFSPEC = (
    "error: src refspec feat/x does not match any\n"
    "error: failed to push some refs to 'https://example.invalid/acme/widgets.git'\n"
)


def _sync_reason(output: str) -> str | None:
    git = FakeGit(sync=[GitError(command="git fetch", exit_code=128, output=output)])
    row = a_row(kind=SYNC_KIND, with_resolved={"timeout_min": 5}, path="stories[0].sync")
    return GitSyncExecutor().execute(a_context(row, git=git, env=an_env())).reason


def _merge_reason(output: str) -> str | None:
    git = FakeGit(merge=[GitError(command="git merge", exit_code=1, output=output)])
    row = a_row(kind=MERGE_KIND, with_resolved={FROM_KEY: FROM_BRANCH, "timeout_min": 5})
    return GitMergeExecutor().execute(a_context(row, git=git, env=an_env())).reason


def _push_reason(output: str) -> str | None:
    git = FakeGit(push=[GitError(command="git push", exit_code=128, output=output)])
    row = a_row(kind=PUSH_KIND, with_resolved={"branch": BRANCH}, path="push")
    return GitPushExecutor().execute(a_context(row, git=git, env=an_env())).reason


def test_a_missing_remote_is_named_by_its_first_fatal_line_not_the_boilerplate_after_it() -> None:
    assert _sync_reason(MISSING_REMOTE) == f"sync failed: {NO_SUCH_REPO}"
    assert _merge_reason(MISSING_REMOTE) == f"merge failed: {NO_SUCH_REPO}"
    assert _push_reason(MISSING_REMOTE) == f"push failed: {NO_SUCH_REPO}"


def test_the_first_fatal_line_wins_over_a_later_error_line_and_is_read_without_indent() -> None:
    output = "hint: waiting\n   fatal: the cause\nerror: failed to push some refs\nfatal: later\n"

    assert _sync_reason(output) == "sync failed: fatal: the cause"


def test_with_no_fatal_line_the_first_error_line_is_the_cause_and_the_generic_one_follows() -> None:
    assert _push_reason(BAD_REFSPEC) == "push failed: error: src refspec feat/x does not match any"


def test_an_error_line_among_plain_lines_is_the_one_quoted() -> None:
    output = "Fetching origin\n  error: cannot lock ref\nplain last line\n"

    assert _merge_reason(output) == "merge failed: error: cannot lock ref"


def test_with_neither_fatal_nor_error_the_last_non_empty_line_is_quoted() -> None:
    output = "first line\nsecond line\n\n  last line  \n\n"

    assert _sync_reason(output) == "sync failed: last line"


def test_a_line_longer_than_the_cut_is_cut_at_exactly_300_characters_with_an_ellipsis() -> None:
    reason = _sync_reason("fatal: " + "x" * 400)

    assert reason == "sync failed: " + ("fatal: " + "x" * 400)[:299] + "…"
    assert reason is not None
    assert len(reason.removeprefix("sync failed: ")) == MAX_LINE == 300  # noqa: PLR2004


def test_a_line_of_exactly_300_characters_is_not_cut() -> None:
    line = "fatal: " + "y" * 293

    assert _sync_reason(line) == f"sync failed: {line}"


def test_empty_or_blank_output_quotes_nothing() -> None:
    assert _sync_reason("") == "sync failed: "
    assert _sync_reason(" \n\t\n") == "sync failed: "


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
