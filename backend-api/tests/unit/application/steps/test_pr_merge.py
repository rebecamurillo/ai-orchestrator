"""`pr.merge`: wait for green checks on the pull request's head, then merge (owner request
2026-12-25). The wait sleeps through the shared `FakeClock`, so no test waits for real."""

from __future__ import annotations

from typing import Any

import pytest

from orchestrator.application.steps import pr_checks, pr_merge
from orchestrator.application.steps.context import StepContext
from orchestrator.application.steps.pr_merge import PrMergeExecutor
from orchestrator.application.steps.registry import executor_for
from orchestrator.domain.ports.github import CheckRun, CommitStatus, GitHubError, PullRequest
from tests.unit.fakes.clock import FakeClock
from tests.unit.fakes.github import MERGE_SHA, Checks, FakeGitHub
from tests.unit.step_fixtures import a_context, a_row, an_environment, without

BRANCH = "fix/issue-12"
SHA = "b" * 40
OPEN = PullRequest(40, "https://github.com/acme/widgets/pull/40", "open", False, SHA, "main")
GREEN: Checks = ((CheckRun("unit", "completed", "success", "https://ci/unit"),), ())
PENDING: Checks = ((CheckRun("unit", "in_progress", None, "https://ci/unit"),), ())
NONE: Checks = ((), ())
MINUTE = 60
DOWN = GitHubError(status=502, message="Bad Gateway", exchange="GET /checks → 502: Bad Gateway")


def run(
    github: FakeGitHub,
    url: str = "https://github.com/acme/widgets.git",
    **with_resolved: Any,
) -> tuple[StepContext, Any, FakeClock]:
    resolved = {"branch": BRANCH, **with_resolved}
    row = a_row(kind=pr_merge.KIND, with_resolved=resolved, path="merge")
    ctx = without(a_context(row, env=an_environment(repository_url=url)), github=github)
    clock = ctx.ports.clock
    assert isinstance(clock, FakeClock)
    return ctx, PrMergeExecutor().execute(ctx), clock


def with_checks(*polls: Checks, **extra: Any) -> FakeGitHub:
    return FakeGitHub(pull_requests=[(BRANCH, OPEN)], checks={SHA: list(polls)}, **extra)


def log_of(ctx: StepContext) -> tuple[str, ...]:
    return ctx.ports.step_log.writes[-1][3]  # type: ignore[union-attr]


def parked(result: Any, kind: str) -> str:
    assert result.status == "error"
    assert result.park is not None and result.park.kind == kind
    return str(result.reason)


def test_the_kind_is_registered() -> None:
    assert isinstance(executor_for("pr.merge"), PrMergeExecutor)


def test_manual_mode_is_done_at_once_and_asks_nothing() -> None:
    github = FakeGitHub()

    _, result, _ = run(github, mode="manual", url="file:///not/github")

    assert result.status == "done"
    assert result.reason == "merge left to a person"
    assert github.calls == []


def test_green_checks_merge_at_the_checked_sha_and_delete_the_branch() -> None:
    github = with_checks(GREEN)

    ctx, result, clock = run(github, method="squash")

    assert result.status == "done"
    assert result.reason == f"merged {MERGE_SHA[:7]} into main"
    assert result.output_ref == OPEN.url
    assert github.called("merge_pull") == [("acme", "widgets", 40, SHA, "squash")]
    assert github.deleted == [BRANCH]
    assert clock.slept == []
    log = log_of(ctx)
    assert "checks: 1 green · 0 pending · 0 failing" in log
    assert "  deleted" in log


def test_pending_checks_are_polled_and_only_a_change_is_logged() -> None:
    github = with_checks(PENDING, PENDING, PENDING, GREEN)

    ctx, result, clock = run(github, wait_min="90")

    assert result.status == "done"
    assert clock.slept == [pr_checks.POLL_SECONDS] * 3
    log = log_of(ctx)
    assert log.count("checks: 0 green · 1 pending (unit) · 0 failing") == 1
    assert "> waiting for the checks of bbbbbbb, at most 90 min" in log


def test_skipped_and_neutral_count_as_green() -> None:
    runs = (
        CheckRun("lint", "completed", "skipped", "u1"),
        CheckRun("docs", "completed", "neutral", "u2"),
    )
    github = with_checks((runs, (CommitStatus("ci/legacy", "success", "u3"),)))

    _, result, _ = run(github)

    assert result.status == "done"


def test_a_failing_check_parks_verify_failed_naming_it_and_stops_polling() -> None:
    failing = (
        CheckRun("unit", "completed", "failure", "https://ci/unit/1"),
        CheckRun("e2e", "in_progress", None, "https://ci/e2e/1"),
    )
    github = with_checks((failing, (CommitStatus("deploy", "error", "https://ci/deploy"),)))

    _, result, clock = run(github)

    reason = parked(result, "verify_failed")
    assert reason == (
        "checks failed on bbbbbbb: unit (https://ci/unit/1), deploy (https://ci/deploy)"
    )
    assert clock.slept == []
    assert github.called("merge_pull") == []


@pytest.mark.parametrize("conclusion", ["cancelled", "timed_out", "action_required", "stale"])
def test_every_other_conclusion_is_failing(conclusion: str) -> None:
    github = with_checks(((CheckRun("unit", "completed", conclusion, "u"),), ()))

    _, result, _ = run(github)

    parked(result, "verify_failed")


def test_a_long_failing_list_is_bounded() -> None:
    runs = tuple(CheckRun(f"c{i}", "completed", "failure", f"u{i}") for i in range(8))

    _, result, _ = run(with_checks((runs, ())))

    assert parked(result, "verify_failed").endswith("c4 (u4) and 3 more")


def test_no_check_after_the_grace_period_parks_when_checks_are_required() -> None:
    github = with_checks(NONE)

    ctx, result, clock = run(github)

    assert parked(result, "verify_failed") == "no check reported on bbbbbbb"
    assert sum(clock.slept) == pr_checks.GRACE_SECONDS
    assert log_of(ctx).count("checks: none reported yet") == 1


def test_no_check_merges_when_checks_are_not_required() -> None:
    github = with_checks(NONE)

    _, result, _ = run(github, require_checks="false", delete_branch=False)

    assert result.status == "done"
    assert github.deleted == []


def test_checks_still_pending_after_the_wait_park_timeout_naming_them() -> None:
    _, result, clock = run(with_checks(PENDING), wait_min=2)

    assert parked(result, "timeout") == "checks still pending on bbbbbbb after 2 min: unit"
    assert sum(clock.slept) == 2 * MINUTE


def test_a_short_wait_with_no_check_ends_at_its_own_limit() -> None:
    _, result, clock = run(with_checks(NONE), wait_min=1)

    assert parked(result, "verify_failed") == "no check reported on bbbbbbb"
    assert sum(clock.slept) == MINUTE


def test_five_unreadable_polls_in_a_row_park_misconfigured() -> None:
    github = with_checks(PENDING, fail={"check_runs": [DOWN] * 5})

    ctx, result, clock = run(github)

    reason = parked(result, "misconfigured")
    assert reason == (
        "reading the checks of bbbbbbb: 5 unreadable polls in a row: GitHub answered 502: "
        '"Bad Gateway"'
    )
    assert len(clock.slept) == pr_checks.MAX_UNREADABLE - 1
    assert "poll unreadable (5/5): GET /checks → 502: Bad Gateway" in log_of(ctx)


def test_an_answer_between_unreadable_polls_resets_the_count() -> None:
    errors: list[GitHubError | None] = [DOWN, DOWN, DOWN, DOWN, None, DOWN, DOWN, DOWN, DOWN]
    github = with_checks(PENDING, PENDING, GREEN, fail={"check_runs": errors})

    _, result, _ = run(github)

    assert result.status == "done"


def test_unreadable_until_the_wait_ends_parks_timeout_with_nothing_seen() -> None:
    github = with_checks(GREEN, fail={"check_runs": [DOWN, DOWN, DOWN]})

    _, result, _ = run(github, wait_min=1)

    assert parked(result, "timeout") == (
        "checks still pending on bbbbbbb after 1 min: none reported yet"
    )


def test_github_refusing_the_checks_read_parks_misconfigured() -> None:
    forbidden = GitHubError(
        status=403, message="Resource not accessible by integration", exchange="GET → 403"
    )

    _, result, _ = run(with_checks(GREEN, fail={"statuses": [forbidden]}))

    assert parked(result, "misconfigured") == (
        'reading the checks of bbbbbbb: GitHub answered 403: "Resource not accessible by '
        'integration"'
    )


def test_github_refusing_the_merge_parks_push_rejected_with_its_message() -> None:
    moved = GitHubError(
        status=409,
        message="Head branch was modified. Review and try the merge again.",
        exchange="PUT /merge → 409",
    )
    github = with_checks(GREEN, fail={"merge_pull": [moved]})

    _, result, _ = run(github)

    assert parked(result, "push_rejected") == (
        'merging pull request #40: GitHub answered 409: "Head branch was modified. Review and '
        'try the merge again."'
    )
    assert github.deleted == []


def test_a_failed_delete_is_a_log_line_not_a_failure() -> None:
    gone = GitHubError(status=422, message="Reference does not exist", exchange="DELETE → 422")

    ctx, result, _ = run(with_checks(GREEN, fail={"delete_branch": [gone]}))

    assert result.status == "done"
    assert "  not deleted: Reference does not exist" in log_of(ctx)


def test_the_default_branch_is_never_deleted() -> None:
    main_pr = PullRequest(41, "u", "open", False, SHA, "release")
    github = FakeGitHub(pull_requests=[("main", main_pr)], checks={SHA: [GREEN]})

    ctx, result, _ = run(github, branch="main")

    assert result.status == "done"
    assert github.deleted == []
    assert "branch main kept: it is the base or the default branch" in log_of(ctx)


def test_a_merged_pull_request_is_already_merged() -> None:
    merged = PullRequest(39, "https://github.com/acme/widgets/pull/39", "closed", True, SHA, "main")
    github = FakeGitHub(pull_requests=[(BRANCH, merged)])

    _, result, _ = run(github)

    assert result.status == "done"
    assert result.reason == "already merged"
    assert result.output_ref == merged.url
    assert github.called("merge_pull") == []


def test_no_pull_request_at_all_parks_misconfigured() -> None:
    closed = PullRequest(38, "u", "closed", False, SHA, "main")

    _, result, _ = run(FakeGitHub(pull_requests=[(BRANCH, closed)]))

    assert (
        parked(result, "misconfigured") == "no open pull request from fix/issue-12 in acme/widgets"
    )


def test_two_open_pull_requests_park_misconfigured() -> None:
    other = PullRequest(41, "u", "open", False, SHA, "release")

    _, result, _ = run(FakeGitHub(pull_requests=[(BRANCH, OPEN), (BRANCH, other)]))

    assert parked(result, "misconfigured") == (
        "2 open pull requests from fix/issue-12 in acme/widgets: pr.merge merges one"
    )


def test_github_refusing_the_lookup_parks_misconfigured() -> None:
    refused = GitHubError(status=401, message="Bad credentials", exchange="GET → 401")

    _, result, _ = run(FakeGitHub(fail={"pulls": [refused]}))

    assert parked(result, "misconfigured") == (
        'finding the pull request from fix/issue-12: GitHub answered 401: "Bad credentials"'
    )


@pytest.mark.parametrize(
    ("with_resolved", "reason"),
    [
        ({"mode": "later"}, "pr.merge: mode 'later' is neither auto nor manual"),
        ({"branch": ""}, "pr.merge needs a branch"),
        ({"method": "octopus"}, "pr.merge: method 'octopus' is not merge, squash or rebase"),
        ({"require_checks": "maybe"}, "pr.merge: require_checks 'maybe' is neither true nor false"),
        ({"delete_branch": "2"}, "pr.merge: delete_branch '2' is neither true nor false"),
        ({"wait_min": "soon"}, "pr.merge: wait_min 'soon' is not a whole number of minutes"),
    ],
)
def test_an_unreadable_option_parks_misconfigured(
    with_resolved: dict[str, str], reason: str
) -> None:
    github = with_checks(GREEN)

    _, result, _ = run(github, **with_resolved)

    assert parked(result, "misconfigured") == reason
    assert github.calls == []


def test_another_host_parks_misconfigured() -> None:
    _, result, _ = run(FakeGitHub(), url="https://example.org/acme/widgets.git")

    assert parked(result, "misconfigured").startswith("pr.merge needs a GitHub repository")


def test_the_options_take_their_defaults() -> None:
    row = a_row(kind=pr_merge.KIND, with_resolved={"branch": BRANCH, "require_checks": True})

    options = pr_merge.read_options(a_context(row))

    assert options == pr_merge.Options(BRANCH, "merge", True, True, 60)


def test_a_picture_reads_as_one_log_line() -> None:
    seen = pr_checks.picture(*PENDING)

    assert seen.line() == "checks: 0 green · 1 pending (unit) · 0 failing"
    assert pr_checks.Picture().line() == "checks: none reported yet"
    assert pr_checks.listed([]) == ""


def test_a_pending_commit_status_is_waited_for() -> None:
    pending_status: Checks = ((), (CommitStatus("ci/legacy", "pending", "u"),))
    github = with_checks(pending_status, GREEN)

    _, result, clock = run(github)

    assert result.status == "done"
    assert clock.slept == [pr_checks.POLL_SECONDS]


@pytest.mark.parametrize(("written", "expected"), [("yes", True), ("TRUE", True), ("off", False)])
def test_a_flag_reads_its_words(written: str, expected: bool) -> None:
    row = a_row(kind=pr_merge.KIND, with_resolved={"branch": BRANCH, "delete_branch": written})

    options = pr_merge.read_options(a_context(row))

    assert isinstance(options, pr_merge.Options)
    assert options.delete_branch is expected
