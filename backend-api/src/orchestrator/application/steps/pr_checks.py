"""`pr.merge`'s wait for the checks of one commit: check runs, commit statuses, check suites.

The wait polls GitHub every `POLL_SECONDS` through the `GitHub` port and sleeps through the
`Clock` port, so this module does no I/O and no real sleeping of its own (AD-2). It is a wait
for a state GitHub has not reached yet, not the re-run of a command that failed: nothing here
is retried, and the first failing check ends it (hard rule 7).

- A completed check run whose conclusion is `success`, `skipped` or `neutral` is green; any
  other conclusion is failing. A commit status `success` is green, `pending` pending, anything
  else failing.
- A check suite that is not `completed` is pending when its app is GitHub Actions or it already
  has check runs: that is a CI run whose check runs do not all exist yet. A queued suite of
  another app with no run is ignored (some apps leave one forever) and named in the log.
- A required check that has not reported is pending under its own name.
- Green is declared only once `GRACE_SECONDS` have passed since the wait began **and** the
  picture has not changed for `SETTLE_SECONDS`: a fast check that reports first must not merge
  before the slow CI run has created its check runs.
- No check, no status and no pending suite after `GRACE_SECONDS`: the repository reported none.
- `MAX_UNREADABLE` unreadable polls in a row (no answer, 5xx, rate limit, or the Run's own
  status unreadable) end the wait.
- The Run's status is read before every poll; a Run that is no longer `running` (a cancel)
  ends the wait at once.
"""

from __future__ import annotations

from collections.abc import Callable, Collection, Sequence
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Literal

from orchestrator.application.steps.github_step import Target
from orchestrator.domain.ports.clock import Clock
from orchestrator.domain.ports.github import CheckRun, CheckSuite, CommitStatus, GitHubError
from orchestrator.domain.ports.run_status import RunStatusUnreadable

POLL_SECONDS = 30
GRACE_SECONDS = 120
SETTLE_SECONDS = 60
MAX_UNREADABLE = 5
#: How many checks a reason names before it says how many more there are.
MAX_LISTED = 5

GREEN_CONCLUSIONS = frozenset({"success", "skipped", "neutral"})
COMPLETED = "completed"
GREEN_STATE = "success"
PENDING_STATE = "pending"
ACTIONS_APP = "github-actions"
RUNNING = "running"
NOT_REPORTED = "{name} (not reported)"
STATUS_UNREADABLE = "the Run's status could not be read"
UNREADABLE_POLL = "poll unreadable ({k}/{max}): {what}"
SUITE = "suite {app}"

Outcome = Literal["green", "none", "failing", "pending", "unreadable", "refused", "stopped"]


@dataclass(frozen=True)
class Check:
    """One check by name, with the page a person opens to read it."""

    name: str
    url: str


@dataclass(frozen=True)
class Picture:
    """What one poll saw, by state, each part sorted so two equal polls compare equal."""

    green: tuple[str, ...] = ()
    pending: tuple[str, ...] = ()
    failing: tuple[Check, ...] = ()
    ignored: tuple[str, ...] = ()

    @property
    def empty(self) -> bool:
        return not (self.green or self.pending or self.failing)

    def line(self) -> str:
        """The step-log line for this picture."""
        ignored = f" · ignored queued suites ({listed(self.ignored)})" if self.ignored else ""
        if self.empty:
            return f"checks: none reported yet{ignored}"
        return (
            f"checks: {len(self.green)} green · {len(self.pending)} pending"
            f"{_names(self.pending)} · {len(self.failing)} failing"
            f"{_names(tuple(check.name for check in self.failing))}{ignored}"
        )


@dataclass(frozen=True)
class Verdict:
    """How the wait ended, the last picture it saw, and what ended it when it was not checks:
    the error, or the Run status that stopped it."""

    outcome: Outcome
    picture: Picture = field(default_factory=Picture)
    error: GitHubError | None = None
    status: str | None = None
    #: Why the Run's own status could not be read, when that ended an unreadable wait.
    status_error: str | None = None


@dataclass(frozen=True)
class Watch:
    """What the wait watches: the repository, the commit, the checks it requires, and how to
    read the Run's status."""

    target: Target
    sha: str
    required: tuple[str, ...]
    run_status: Callable[[], str | None]


def _names(names: Sequence[str]) -> str:
    return f" ({listed(names)})" if names else ""


def listed(names: Sequence[str]) -> str:
    """At most `MAX_LISTED` names, then how many more there are."""
    shown = ", ".join(names[:MAX_LISTED])
    more = len(names) - MAX_LISTED
    return f"{shown} and {more} more" if more > 0 else shown


def picture(
    runs: Sequence[CheckRun],
    statuses: Sequence[CommitStatus],
    suites: Sequence[CheckSuite] = (),
    required: Collection[str] = (),
) -> Picture:
    """Sort one poll into green, pending, failing and ignored."""
    green: list[str] = []
    pending: list[str] = []
    failing: list[Check] = []
    for run in runs:
        if run.status != COMPLETED:
            pending.append(run.name)
        elif run.conclusion in GREEN_CONCLUSIONS:
            green.append(run.name)
        else:
            failing.append(Check(run.name, run.url))
    for status in statuses:
        if status.state == GREEN_STATE:
            green.append(status.context)
        elif status.state == PENDING_STATE:
            pending.append(status.context)
        else:
            failing.append(Check(status.context, status.url))
    ignored: list[str] = []
    for suite in suites:
        if suite.status == COMPLETED:
            continue
        if suite.app == ACTIONS_APP or suite.runs > 0:
            pending.append(SUITE.format(app=suite.app))
        else:
            ignored.append(suite.app)
    seen = {*green, *pending, *(check.name for check in failing)}
    pending.extend(NOT_REPORTED.format(name=name) for name in required if name not in seen)
    return Picture(
        tuple(sorted(green)),
        tuple(sorted(pending)),
        tuple(sorted(failing, key=lambda check: check.name)),
        tuple(sorted(ignored)),
    )


def wait(watch: Watch, wait_min: int, clock: Clock, log: Callable[[str], None]) -> Verdict:
    """Poll until the checks are green and settled, one fails, none come, time is up, or the
    Run stops running."""
    start = clock.now()
    deadline = start + timedelta(minutes=wait_min)
    grace = start + timedelta(seconds=min(GRACE_SECONDS, wait_min * 60))
    last, changed_at, seen_once, unreadable = Picture(), start, False, 0
    while True:
        try:
            status = watch.run_status()
            if status != RUNNING:
                return Verdict("stopped", last, status=status)
            seen = _poll(watch)
        except (GitHubError, RunStatusUnreadable) as error:
            if isinstance(error, GitHubError) and not error.unreadable:
                return Verdict("refused", last, error)
            unreadable += 1
            log(UNREADABLE_POLL.format(k=unreadable, max=MAX_UNREADABLE, what=described(error)))
            if unreadable == MAX_UNREADABLE:
                return _unreadable(last, error)
        else:
            unreadable = 0
            if seen != last or not seen_once:
                log(seen.line())
                changed_at = clock.now()
            last, seen_once = seen, True
            outcome = _judged(seen, clock.now(), grace, changed_at)
            if outcome is not None:
                return Verdict(outcome, seen)
        if clock.now() >= deadline:
            return Verdict("pending", last)
        clock.sleep(POLL_SECONDS)


def described(error: GitHubError | RunStatusUnreadable) -> str:
    """An unreadable poll's cause for its step-log line."""
    if isinstance(error, GitHubError):
        return error.exchange
    return f"{STATUS_UNREADABLE}: {error}"


def _unreadable(last: Picture, error: GitHubError | RunStatusUnreadable) -> Verdict:
    if isinstance(error, GitHubError):
        return Verdict("unreadable", last, error)
    return Verdict("unreadable", last, status_error=str(error))


def _poll(watch: Watch) -> Picture:
    target = watch.target
    runs = target.github.check_runs(target.owner, target.repo, watch.sha)
    statuses = target.github.statuses(target.owner, target.repo, watch.sha)
    suites = target.github.check_suites(target.owner, target.repo, watch.sha)
    return picture(runs, statuses, suites, watch.required)


def _judged(seen: Picture, now: datetime, grace: datetime, changed_at: datetime) -> Outcome | None:
    """How one picture ends the wait, or `None` to keep waiting."""
    if seen.failing:
        return "failing"
    if now < grace or seen.pending:
        return None
    if seen.empty:
        return "none"
    settled = now - changed_at >= timedelta(seconds=SETTLE_SECONDS)
    return "green" if settled else None
