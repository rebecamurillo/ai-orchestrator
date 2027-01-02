"""`pr.merge` waits a bounded time for GitHub to show the pull request at the pushed commit
(issue #128 review, 2027-01-02).

GitHub moves an open pull request's head a moment after its branch is pushed, so a `merge` row
that runs right after a push can read the previous head. The row reads the pull request again
every `HEAD_POLL_SECONDS` for at most `HEAD_WAIT_SECONDS` before it parks `push_rejected`; it
never checks or merges a head other than the worktree's HEAD. The shared `FakeClock` moves
GitHub on through its `on_sleep` hook, so no test sleeps for real.
"""

from __future__ import annotations

from collections.abc import Callable
from dataclasses import replace
from typing import Any

from orchestrator.application.steps import pr_checks, pr_merge
from orchestrator.application.steps.context import StepContext
from orchestrator.application.steps.pr_merge import PrMergeExecutor
from orchestrator.domain.ports.github import CheckRun, GitHubError, PullRequest
from orchestrator.domain.ports.run_status import RunStatusUnreadable
from orchestrator.domain.values import StepResult
from tests.unit.fakes.clock import FakeClock
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.github import MERGE_SHA, Checks, FakeGitHub
from tests.unit.fakes.run_status import Answer, FakeRunStatus
from tests.unit.step_fixtures import WORKTREE, a_context, a_row, an_environment, without

BRANCH = "fix/issue-128"
OURS = "b" * 40
FIRST = "a" * 40
THIRD = "d" * 40
URL = "https://github.com/acme/widgets/pull/40"
GREEN: Checks = ((CheckRun("unit", "completed", "success", "https://ci/unit"),), ())
WAIT = pr_merge.HEAD_WAIT_SECONDS
STEP = pr_merge.HEAD_POLL_SECONDS
#: Reads of the open pull request after the first one, when its head never moves.
REREADS = WAIT // STEP
WAITING = "> waiting for GitHub to show pull request #40 at bbbbbbb, at most 120 s"
NOT_OURS = f"the pull request head {FIRST} is not the commit this Run pushed ({OURS})"
DOWN = GitHubError(status=502, message="Bad Gateway", exchange="GET → 502")


def pull(head: str, *, state: str = "open", merged: bool = False) -> PullRequest:
    return PullRequest(40, URL, state, merged, head, "main")


class GitHubMoves:
    """After the `after`-th sleep of the clock, GitHub reports the pull request `becomes`."""

    def __init__(self, github: FakeGitHub, after: int, becomes: PullRequest) -> None:
        self.github, self.after, self.becomes, self.sleeps = github, after, becomes, 0

    def __call__(self) -> None:
        self.sleeps += 1
        if self.sleeps == self.after:
            self.github.pull_requests = [(BRANCH, self.becomes)]


def run(
    github: FakeGitHub,
    *moves: tuple[int, PullRequest],
    status: FakeRunStatus | None = None,
    also_on_sleep: Callable[[FakeClock], None] | None = None,
    clock_setup: Callable[[FakeClock], None] | None = None,
    **with_resolved: Any,
) -> tuple[StepContext, StepResult, FakeClock]:
    hooks = [GitHubMoves(github, after, becomes) for after, becomes in moves]

    def on_sleep() -> None:
        for hook in hooks:
            hook()
        if also_on_sleep is not None:
            also_on_sleep(clock)

    row = a_row(kind=pr_merge.KIND, with_resolved={"branch": BRANCH, **with_resolved})
    ctx = a_context(
        row,
        env=an_environment(repository_url="https://github.com/acme/widgets.git"),
        git=FakeGit(heads={WORKTREE: [OURS]}),
    )
    clock = FakeClock(on_sleep=on_sleep)
    if clock_setup is not None:
        clock_setup(clock)
    ctx = without(ctx, github=github, run_status=status or FakeRunStatus(), clock=clock)
    return ctx, PrMergeExecutor().execute(ctx), clock


def github_at(head: str, **extra: Any) -> FakeGitHub:
    return FakeGitHub(pull_requests=[(BRANCH, pull(head))], checks={OURS: [GREEN]}, **extra)


def log_of(ctx: StepContext) -> tuple[str, ...]:
    return ctx.ports.step_log.writes[-1][3]  # type: ignore[union-attr]


def open_reads(github: FakeGitHub) -> int:
    return len([args for args in github.called("pulls") if args[3] == "open"])


def parked(result: StepResult, kind: str) -> str:
    assert result.status == "error"
    assert result.park is not None and result.park.kind == kind
    return str(result.reason)


def test_the_wait_is_two_minutes_read_every_five_seconds() -> None:
    assert (WAIT, STEP) == (120, 5)


def test_a_head_that_catches_up_after_three_reads_goes_on_to_the_checks_and_merges() -> None:
    github = github_at(FIRST)

    ctx, result, clock = run(github, (3, pull(OURS)))

    assert result.status == "done", result.reason
    assert result.reason == f"merged {MERGE_SHA[:7]} into main"
    assert github.called("merge_pull") == [("acme", "widgets", 40, OURS, "merge")]
    assert open_reads(github) == 1 + 3
    poll = pr_checks.POLL_SECONDS
    assert clock.slept == [STEP] * 3 + [poll] * (pr_checks.GRACE_SECONDS // poll)
    log = log_of(ctx)
    start = log.index(WAITING)
    assert log[start - 1 : start + 2] == (f"  #40 at {FIRST}", WAITING, f"  #40 at {OURS}")
    assert log[start + 2].startswith("> GET rules of main")


def test_a_head_that_never_catches_up_parks_push_rejected_after_the_bounded_wait() -> None:
    github = github_at(FIRST)

    ctx, result, clock = run(github)

    assert parked(result, "push_rejected") == NOT_OURS
    assert open_reads(github) == 1 + REREADS
    assert clock.slept == [STEP] * REREADS
    assert sum(clock.slept) == WAIT
    assert github.called("check_runs") == []
    assert github.called("merge_pull") == []
    log = log_of(ctx)
    assert log.count(WAITING) == 1
    assert log[-3:] == (f"  #40 at {FIRST}", WAITING, f"parked push_rejected: {NOT_OURS}")


def test_each_changed_answer_is_one_log_line_and_the_last_head_seen_is_named() -> None:
    github = github_at(FIRST)

    ctx, result, _ = run(github, (2, pull(THIRD)))

    assert parked(result, "push_rejected") == (
        f"the pull request head {THIRD} is not the commit this Run pushed ({OURS})"
    )
    assert log_of(ctx)[-4:-1] == (f"  #40 at {FIRST}", WAITING, f"  #40 at {THIRD}")


def test_github_refusing_a_later_read_parks_misconfigured_like_the_first_read() -> None:
    refused = GitHubError(status=401, message="Bad credentials", exchange="GET → 401")
    answers: list[GitHubError | None] = [None, None, refused]
    github = github_at(FIRST, fail={"pulls": answers.copy()})

    ctx, result, clock = run(github)

    assert parked(result, "misconfigured") == (
        'finding the pull request fix/issue-128 → main: GitHub answered 401: "Bad credentials"'
    )
    assert open_reads(github) == len(answers)
    assert clock.slept == [STEP] * (len(answers) - 1)
    assert github.called("merge_pull") == []
    assert log_of(ctx)[-2] == "  GET → 401"


def test_a_run_cancelled_during_the_wait_stops_it_and_merges_nothing() -> None:
    answers: list[Answer] = ["running", "cancelled"]
    status = FakeRunStatus(answers.copy())
    github = github_at(FIRST)

    ctx, result, _ = run(github, status=status)

    assert parked(result, "misconfigured") == (
        "the Run is cancelled: the wait for the pull request's head stopped and nothing was merged"
    )
    assert status.asked == [ctx.attempt.run_id] * len(answers)
    assert open_reads(github) == len(answers)
    assert github.called("merge_pull") == []


def test_an_unreadable_github_answer_is_one_log_line_and_the_wait_goes_on() -> None:
    """Review of #128 (2027-01-02): a 5xx, timeout or rate limit during the wait is an
    unreadable poll, as in the checks wait, not the end of the row."""
    github = github_at(FIRST, fail={"pulls": [None, DOWN]})

    ctx, result, clock = run(github, (2, pull(OURS)))

    assert result.status == "done", result.reason
    assert github.called("merge_pull") == [("acme", "widgets", 40, OURS, "merge")]
    assert open_reads(github) == 1 + 2
    assert clock.slept[:2] == [STEP, STEP]
    log = log_of(ctx)
    start = log.index(WAITING)
    assert log[start + 1 : start + 3] == ("poll unreadable (1/5): GET → 502", f"  #40 at {OURS}")


def test_five_unreadable_github_answers_in_a_row_park_misconfigured_as_a_failed_lookup() -> None:
    k = pr_checks.MAX_UNREADABLE
    github = github_at(FIRST, fail={"pulls": [None, *([DOWN] * k)]})

    ctx, result, clock = run(github)

    assert parked(result, "misconfigured") == (
        'finding the pull request fix/issue-128 → main: GitHub answered 502: "Bad Gateway"'
    )
    assert open_reads(github) == 1 + k
    assert clock.slept == [STEP] * k
    log = log_of(ctx)
    assert [line for line in log if line.startswith("poll unreadable")] == [
        f"poll unreadable ({n}/{k}): GET → 502" for n in range(1, k + 1)
    ]
    assert github.called("merge_pull") == []


def test_a_readable_answer_between_unreadable_ones_resets_the_count() -> None:
    k = pr_checks.MAX_UNREADABLE
    github = github_at(
        FIRST, fail={"pulls": [None, *([DOWN] * (k - 1)), None, *([DOWN] * (k - 1))]}
    )

    _, result, clock = run(github)

    assert parked(result, "push_rejected") == NOT_OURS
    assert clock.slept == [STEP] * REREADS


def test_a_rate_limited_answer_counts_as_unreadable() -> None:
    limited = GitHubError(status=403, message="rate", exchange="GET → 403", rate_limited=True)
    github = github_at(FIRST, fail={"pulls": [None, limited]})

    ctx, result, _ = run(github, (2, pull(OURS)))

    assert result.status == "done", result.reason
    assert "poll unreadable (1/5): GET → 403" in log_of(ctx)


def test_an_unreadable_run_status_once_is_one_log_line_and_the_wait_goes_on() -> None:
    down = RunStatusUnreadable("OperationalError")
    status = FakeRunStatus([down, "running"])
    github = github_at(FIRST)

    ctx, result, _ = run(github, (2, pull(OURS)), status=status)

    assert result.status == "done", result.reason
    assert "poll unreadable (1/5): the Run's status could not be read: OperationalError" in (
        log_of(ctx)
    )


def test_five_unreadable_run_statuses_in_a_row_park_misconfigured() -> None:
    status = FakeRunStatus([RunStatusUnreadable("OperationalError")])
    github = github_at(FIRST)

    _, result, clock = run(github, status=status)

    assert parked(result, "misconfigured") == (
        "the Run's status could not be read for 5 polls in a row (OperationalError): "
        "nothing was merged"
    )
    assert clock.slept == [STEP] * pr_checks.MAX_UNREADABLE
    assert open_reads(github) == 1
    assert github.called("merge_pull") == []


def test_a_clock_that_does_not_move_ends_the_wait_after_the_capped_number_of_sleeps() -> None:
    def stuck(clock: FakeClock) -> None:
        clock.advance = lambda seconds: clock.now()  # type: ignore[method-assign]

    github = github_at(FIRST)

    _, result, clock = run(github, clock_setup=stuck)

    assert parked(result, "push_rejected") == NOT_OURS
    assert clock.slept == [STEP] * REREADS
    assert open_reads(github) == 1 + REREADS


def test_a_clock_that_jumps_ends_the_wait_at_its_time_limit_before_the_count() -> None:
    github = github_at(FIRST)

    _, result, clock = run(github, also_on_sleep=lambda clock: clock.advance(WAIT / 2))

    assert parked(result, "push_rejected") == NOT_OURS
    assert clock.slept == [STEP, STEP]
    assert open_reads(github) == 1 + 2


def test_a_pull_request_merged_at_this_runs_commit_during_the_wait_is_already_merged() -> None:
    github = github_at(FIRST)

    ctx, result, _ = run(github, (1, pull(OURS, state="closed", merged=True)))

    assert result.status == "done"
    assert result.reason == "already merged"
    assert result.output_ref == URL
    assert github.called("merge_pull") == []
    assert log_of(ctx)[-3:] == (
        WAITING,
        "  none open; > GET closed pulls acme/widgets head fix/issue-128",
        "already merged",
    )


def test_a_pull_request_closed_at_another_commit_during_the_wait_is_no_pull_request() -> None:
    github = github_at(FIRST)

    _, result, _ = run(github, (1, replace(pull(FIRST), state="closed")))

    assert parked(result, "misconfigured") == (
        "no open pull request fix/issue-128 → main in acme/widgets"
    )


def test_a_head_already_at_this_runs_commit_does_not_wait() -> None:
    github = github_at(OURS)

    ctx, result, clock = run(github)

    assert result.status == "done"
    assert open_reads(github) == 1
    assert STEP not in clock.slept
    assert WAITING not in log_of(ctx)


def test_manual_mode_asks_github_nothing_and_never_waits() -> None:
    github = github_at(FIRST)

    _, result, clock = run(github, mode="manual")

    assert result.status == "done"
    assert result.reason == "merge left to a person"
    assert github.calls == []
    assert clock.slept == []
