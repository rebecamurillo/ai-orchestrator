"""`pr.merge`: wait for green, settled checks on this Run's pull request, then merge (owner
request 2026-12-25, and its review fix round). The wait sleeps through the shared `FakeClock`,
so no test waits for real."""

from __future__ import annotations

from typing import Any

import pytest

from orchestrator.application.steps import pr_checks, pr_merge, pr_merge_options
from orchestrator.application.steps.context import StepContext
from orchestrator.application.steps.pr_merge import PrMergeExecutor
from orchestrator.application.steps.registry import executor_for
from orchestrator.domain.ports.github import (
    CheckRun,
    CheckSuite,
    CommitStatus,
    GitHubError,
    PullRequest,
)
from orchestrator.domain.ports.run_status import RunStatusUnreadable
from tests.unit.fakes.clock import FakeClock
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.github import MERGE_SHA, Checks, FakeGitHub
from tests.unit.fakes.run_status import Answer, FakeRunStatus
from tests.unit.step_fixtures import WORKTREE, a_context, a_row, an_environment, without

BRANCH = "fix/issue-12"
SHA = "b" * 40
OTHER = "c" * 40
MINUTE = 60
POLL = pr_checks.POLL_SECONDS
#: Polls a green picture takes before it is declared: grace, then settled.
TO_GREEN = pr_checks.GRACE_SECONDS // POLL
OPEN = PullRequest(40, "https://github.com/acme/widgets/pull/40", "open", False, SHA, "main")
UNIT = CheckRun("unit", "completed", "success", "https://ci/unit")
FAST = CheckRun("title-lint", "completed", "success", "https://ci/lint")
GREEN: Checks = ((UNIT,), ())
PENDING: Checks = ((CheckRun("unit", "in_progress", None, "https://ci/unit"),), ())
NONE: Checks = ((), ())
DOWN = GitHubError(status=502, message="Bad Gateway", exchange="GET /checks → 502: Bad Gateway")


def run(
    github: FakeGitHub,
    *,
    url: str = "https://github.com/acme/widgets.git",
    head: str | None = SHA,
    status: FakeRunStatus | None = None,
    **with_resolved: Any,
) -> tuple[StepContext, Any, FakeClock]:
    resolved = {"branch": BRANCH, **with_resolved}
    row = a_row(kind=pr_merge.KIND, with_resolved=resolved, path="merge")
    git = FakeGit(heads={WORKTREE: [head]})
    ctx = a_context(row, env=an_environment(repository_url=url), git=git)
    ctx = without(ctx, github=github, run_status=status or FakeRunStatus())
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


def test_green_checks_merge_after_the_grace_period_at_the_checked_sha() -> None:
    github = with_checks(GREEN)

    ctx, result, clock = run(github, method="squash")

    assert result.status == "done"
    assert result.reason == f"merged {MERGE_SHA[:7]} into main"
    assert result.output_ref == OPEN.url
    assert github.called("merge_pull") == [("acme", "widgets", 40, SHA, "squash")]
    assert github.deleted == [BRANCH]
    assert clock.slept == [POLL] * TO_GREEN
    log = log_of(ctx)
    assert log.count("checks: 1 green · 0 pending · 0 failing") == 1
    assert "  deleted" in log


def test_a_partial_check_set_followed_by_a_late_failure_never_merges() -> None:
    """Review probe F1: a fast check is green before the CI run has created its runs."""
    late = ((FAST, CheckRun("unit-tests", "completed", "failure", "https://ci/u")), ())
    github = with_checks(((FAST,), ()), late)

    _, result, _ = run(github)

    assert parked(result, "verify_failed") == "checks failed on bbbbbbb: unit-tests (https://ci/u)"
    assert github.called("merge_pull") == []


def test_a_late_appearing_pending_check_holds_the_merge_until_it_is_green_and_settled() -> None:
    fast: Checks = ((FAST,), ())
    pending: Checks = ((FAST, CheckRun("unit", "queued", None, "u")), ())
    done: Checks = ((FAST, UNIT), ())
    github = with_checks(fast, fast, pending, done)

    _, result, clock = run(github)

    assert result.status == "done"
    # the picture last changed at the fourth poll (90 s); it is settled 60 s later
    assert sum(clock.slept) == 3 * POLL + pr_checks.SETTLE_SECONDS


def test_an_unfinished_actions_suite_is_pending_even_without_runs() -> None:
    suites = {
        SHA: [
            (CheckSuite("github-actions", "queued", 0),),
            (CheckSuite("github-actions", "completed", 1),),
        ]
    }
    github = with_checks(((FAST,), ()), ((FAST,), ()), GREEN, suites=suites)

    ctx, result, _ = run(github)

    assert result.status == "done"
    assert "checks: 1 green · 1 pending (suite github-actions) · 0 failing" in log_of(ctx)


def test_an_unfinished_suite_with_runs_is_pending_whatever_its_app() -> None:
    suites = {SHA: [(CheckSuite("circleci", "in_progress", 2),)]}

    _, result, _ = run(with_checks(GREEN, suites=suites), wait_min=3)

    assert parked(result, "timeout") == (
        "checks still pending on bbbbbbb after 3 min: suite circleci"
    )


def test_a_queued_suite_of_another_app_without_runs_is_ignored_and_named() -> None:
    suites = {SHA: [(CheckSuite("stale-bot", "queued", 0),)]}

    ctx, result, _ = run(with_checks(GREEN, suites=suites))

    assert result.status == "done"
    assert any("ignored queued suites (stale-bot)" in line for line in log_of(ctx))


def test_a_required_check_that_never_reports_parks_timeout_naming_it() -> None:
    _, result, _ = run(with_checks(GREEN), required="e2e, unit", wait_min=3)

    assert parked(result, "timeout") == (
        "checks still pending on bbbbbbb after 3 min: e2e (not reported)"
    )


def test_the_base_branch_rules_add_their_required_checks() -> None:
    github = with_checks(GREEN, required={"main": ("ci/build",)})

    ctx, result, _ = run(github, wait_min=3)

    assert parked(result, "timeout").endswith("ci/build (not reported)")
    assert github.called("required_checks") == [("acme", "widgets", "main")]
    assert "  required: ci/build" in log_of(ctx)


def test_a_required_check_that_reports_green_lets_the_merge_through() -> None:
    green = ((UNIT,), (CommitStatus("ci/build", "success", "u"),))
    github = with_checks(green, required={"main": ("ci/build",)})

    _, result, _ = run(github, required=["unit"])

    assert result.status == "done"


def test_unreadable_rules_are_a_log_line_not_a_stop() -> None:
    forbidden = GitHubError(status=403, message="Resource not accessible", exchange="GET → 403")

    ctx, result, _ = run(with_checks(GREEN, fail={"required_checks": [forbidden]}))

    assert result.status == "done"
    assert any("rules unreadable" in line for line in log_of(ctx))


def test_skipped_and_neutral_count_as_green() -> None:
    runs = (
        CheckRun("lint", "completed", "skipped", "u1"),
        CheckRun("docs", "completed", "neutral", "u2"),
    )
    github = with_checks((runs, (CommitStatus("ci/legacy", "success", "u3"),)))

    _, result, _ = run(github)

    assert result.status == "done"


def test_a_pending_commit_status_is_waited_for() -> None:
    pending_status: Checks = ((), (CommitStatus("ci/legacy", "pending", "u"),))

    _, result, _ = run(with_checks(pending_status, GREEN))

    assert result.status == "done"


def test_a_failing_check_parks_verify_failed_naming_it_and_stops_polling() -> None:
    failing = (
        CheckRun("unit", "completed", "failure", "https://ci/unit/1"),
        CheckRun("e2e", "in_progress", None, "https://ci/e2e/1"),
    )
    github = with_checks((failing, (CommitStatus("deploy", "error", "https://ci/deploy"),)))

    _, result, clock = run(github)

    reason = parked(result, "verify_failed")
    assert (
        reason == "checks failed on bbbbbbb: deploy (https://ci/deploy), unit (https://ci/unit/1)"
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
    _, result, clock = run(with_checks(NONE))

    assert parked(result, "verify_failed") == "no check reported on bbbbbbb"
    assert sum(clock.slept) == pr_checks.GRACE_SECONDS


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

    assert parked(result, "misconfigured") == (
        "reading the checks of bbbbbbb: 5 unreadable polls in a row: GitHub answered 502: "
        '"Bad Gateway"'
    )
    assert len(clock.slept) == pr_checks.MAX_UNREADABLE - 1
    assert "poll unreadable (5/5): GET /checks → 502: Bad Gateway" in log_of(ctx)


def test_a_rate_limited_403_is_waited_through_like_any_unreadable_poll() -> None:
    limited = GitHubError(status=403, message="rate limit", exchange="GET → 403", rate_limited=True)

    _, result, _ = run(with_checks(GREEN, fail={"check_runs": [limited, limited]}))

    assert result.status == "done"


def test_an_answer_between_unreadable_polls_resets_the_count() -> None:
    errors: list[GitHubError | None] = [DOWN, DOWN, DOWN, DOWN, None, DOWN, DOWN, DOWN, DOWN]

    _, result, _ = run(with_checks(PENDING, PENDING, GREEN, fail={"check_runs": errors}))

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


def test_a_run_cancelled_during_the_wait_stops_it_and_never_merges() -> None:
    """Review finding F2: the wait reads the Run's status before every poll."""
    status = FakeRunStatus(["running", "running", "cancelled"])
    github = with_checks(GREEN)

    ctx, result, _ = run(github, status=status)

    assert parked(result, "misconfigured") == (
        "the Run is cancelled: the checks wait stopped and nothing was merged"
    )
    assert github.called("merge_pull") == []
    assert status.asked == [ctx.attempt.run_id] * 3


def test_a_run_cancelled_just_before_the_merge_is_not_merged() -> None:
    status = FakeRunStatus(["running"] * (TO_GREEN + 1) + ["cancelled"])
    github = with_checks(GREEN)

    _, result, _ = run(github, status=status)

    assert parked(result, "misconfigured").startswith("the Run is cancelled")
    assert github.called("merge_pull") == []
    assert len(status.asked) == TO_GREEN + 2


def test_an_unreadable_status_counts_with_the_unreadable_polls() -> None:
    """Review round 2, N1: one database hiccup must not lose the Run."""
    down = RunStatusUnreadable("OperationalError")
    github = with_checks(GREEN)

    ctx, result, clock = run(github, status=FakeRunStatus([down] * 5))

    assert parked(result, "misconfigured") == (
        "the Run's status could not be read for 5 polls in a row (OperationalError): "
        "nothing was merged"
    )
    assert github.called("merge_pull") == []
    assert len(clock.slept) == pr_checks.MAX_UNREADABLE - 1
    assert "poll unreadable (1/5): the Run's status could not be read: OperationalError" in log_of(
        ctx
    )


def test_a_status_read_again_after_a_hiccup_lets_the_wait_go_on() -> None:
    down = RunStatusUnreadable("OperationalError")
    answers: list[Answer] = [down, down, "running"]

    _, result, _ = run(with_checks(GREEN), status=FakeRunStatus(answers))

    assert result.status == "done"


def test_an_unreadable_status_just_before_the_merge_parks_and_merges_nothing() -> None:
    down = RunStatusUnreadable("OperationalError")
    answers: list[Answer] = ["running"] * (TO_GREEN + 1) + [down]
    github = with_checks(GREEN)

    _, result, _ = run(github, status=FakeRunStatus(answers))

    assert parked(result, "misconfigured") == (
        "the Run's status could not be read just before the merge (OperationalError): "
        "nothing was merged"
    )
    assert github.called("merge_pull") == []


def test_green_checks_that_never_hold_still_say_so_at_the_timeout() -> None:
    """Review round 2, N4: nothing pending, but the picture changed at every poll."""
    both: Checks = ((FAST, UNIT), ())
    fast: Checks = ((FAST,), ())

    _, result, _ = run(with_checks(*([both, fast] * 40)), wait_min=10)

    assert parked(result, "timeout") == (
        "checks on bbbbbbb were green but did not stay unchanged for 60 s within 10 min: "
        "title-lint, unit"
    )


def test_without_the_status_port_the_wiring_bug_raises() -> None:
    row = a_row(kind=pr_merge.KIND, with_resolved={"branch": BRANCH})
    ctx = without(a_context(row, git=FakeGit(heads={WORKTREE: [SHA]})), github=with_checks(GREEN))

    with pytest.raises(RuntimeError, match=r"StepPorts\.run_status is not set"):
        PrMergeExecutor().execute(ctx)


def test_github_refusing_the_merge_parks_push_rejected_with_its_message() -> None:
    moved = GitHubError(status=409, message="Head branch was modified.", exchange="PUT → 409")
    github = with_checks(GREEN, fail={"merge_pull": [moved]})

    _, result, _ = run(github)

    assert parked(result, "push_rejected") == (
        'merging pull request #40: GitHub answered 409: "Head branch was modified."'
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

    ctx, result, _ = run(github, branch="main", base="release")

    assert result.status == "done"
    assert github.deleted == []
    assert "branch main kept: it is the base or the default branch" in log_of(ctx)


def test_the_pull_request_is_found_by_head_and_base() -> None:
    """Review finding F7: a pull request of the same head to another base is not this Run's."""
    release = PullRequest(41, "u41", "open", False, SHA, "release")
    github = FakeGitHub(pull_requests=[(BRANCH, release), (BRANCH, OPEN)], checks={SHA: [GREEN]})

    _, result, _ = run(github, base="main")

    assert result.status == "done"
    assert github.called("merge_pull")[0][2] == OPEN.number


def test_a_pull_request_to_another_base_only_is_no_pull_request() -> None:
    release = PullRequest(41, "u41", "open", False, SHA, "release")

    _, result, _ = run(FakeGitHub(pull_requests=[(BRANCH, release)]))

    assert parked(result, "misconfigured") == (
        "no open pull request fix/issue-12 → main in acme/widgets"
    )


def test_a_head_that_is_not_this_runs_commit_parks_push_rejected() -> None:
    github = with_checks(GREEN)

    _, result, _ = run(github, head=OTHER)

    assert parked(result, "push_rejected") == (
        f"the pull request head {SHA} is not the commit this Run pushed ({OTHER})"
    )
    assert github.called("check_runs") == []


def test_a_worktree_without_a_commit_parks_misconfigured() -> None:
    _, result, _ = run(with_checks(GREEN), head=None)

    assert parked(result, "misconfigured") == "pr.merge: the worktree has no commit at HEAD"


def test_a_pull_request_merged_at_this_runs_commit_is_already_merged() -> None:
    merged = PullRequest(39, "https://github.com/acme/widgets/pull/39", "closed", True, SHA, "main")
    github = FakeGitHub(pull_requests=[(BRANCH, merged)])

    _, result, _ = run(github)

    assert result.status == "done"
    assert result.reason == "already merged"
    assert result.output_ref == merged.url
    assert github.called("merge_pull") == []


def test_a_pull_request_of_the_same_name_merged_at_another_commit_is_ignored() -> None:
    """Review finding F8."""
    someone_elses = PullRequest(38, "u", "closed", True, OTHER, "main")

    _, result, _ = run(FakeGitHub(pull_requests=[(BRANCH, someone_elses)]))

    assert parked(result, "misconfigured").startswith("no open pull request")


def test_github_refusing_the_lookup_parks_misconfigured() -> None:
    refused = GitHubError(status=401, message="Bad credentials", exchange="GET → 401")

    _, result, _ = run(FakeGitHub(fail={"pulls": [refused]}))

    assert parked(result, "misconfigured") == (
        'finding the pull request fix/issue-12 → main: GitHub answered 401: "Bad credentials"'
    )


@pytest.mark.parametrize(
    ("with_resolved", "reason"),
    [
        ({"mode": "later"}, "pr.merge: mode 'later' is neither auto nor manual"),
        ({"branch": ""}, "pr.merge needs a branch and a base"),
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

    options = pr_merge_options.read_options(a_context(row))

    assert options == pr_merge_options.Options(BRANCH, "main", "merge", True, True, 60, ())


@pytest.mark.parametrize(
    ("written", "expected"),
    [
        ("", ()),
        (None, ()),
        ("e2e, unit ,, e2e", ("e2e", "unit")),
        (["ci/build", " lint "], ("ci/build", "lint")),
    ],
)
def test_required_names_read_a_list_or_a_comma_separated_string(
    written: object, expected: tuple[str, ...]
) -> None:
    assert pr_merge_options.required_names(written) == expected


@pytest.mark.parametrize(("written", "expected"), [("yes", True), ("TRUE", True), ("off", False)])
def test_a_flag_reads_its_words(written: str, expected: bool) -> None:
    row = a_row(kind=pr_merge.KIND, with_resolved={"branch": BRANCH, "delete_branch": written})

    options = pr_merge_options.read_options(a_context(row))

    assert isinstance(options, pr_merge_options.Options)
    assert options.delete_branch is expected


def test_a_picture_reads_as_one_log_line() -> None:
    seen = pr_checks.picture(*PENDING)

    assert seen.line() == "checks: 0 green · 1 pending (unit) · 0 failing"
    assert pr_checks.Picture().line() == "checks: none reported yet"
    assert pr_checks.Picture(ignored=("bot",)).line() == (
        "checks: none reported yet · ignored queued suites (bot)"
    )
    assert pr_checks.listed([]) == ""
