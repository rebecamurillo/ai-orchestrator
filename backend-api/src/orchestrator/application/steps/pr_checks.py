"""`pr.merge`'s wait for the checks of one commit: check runs and commit statuses together.

The wait polls GitHub every `POLL_SECONDS` through the `GitHub` port and sleeps through the
`Clock` port, so this module does no I/O and no real sleeping of its own (AD-2). It is a wait
for a state GitHub has not reached yet, not the re-run of a command that failed: nothing here
is retried, and the first failing check ends it (hard rule 7).

- A completed check run whose conclusion is `success`, `skipped` or `neutral` is green; any
  other conclusion is failing (`failure`, `cancelled`, `timed_out`, `action_required`, and the
  rarer ones GitHub may add). A commit status `success` is green, `pending` pending, anything
  else failing.
- No check and no status at all after `GRACE_SECONDS`: the repository reported none.
- `MAX_UNREADABLE` unreadable polls in a row (no answer, 5xx, 429) end the wait.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from dataclasses import dataclass, field
from datetime import timedelta
from typing import Literal

from orchestrator.application.steps.github_step import Target
from orchestrator.domain.ports.clock import Clock
from orchestrator.domain.ports.github import CheckRun, CommitStatus, GitHubError

POLL_SECONDS = 30
GRACE_SECONDS = 120
MAX_UNREADABLE = 5
#: How many checks a reason names before it says how many more there are.
MAX_LISTED = 5

GREEN_CONCLUSIONS = frozenset({"success", "skipped", "neutral"})
COMPLETED = "completed"
GREEN_STATE = "success"
PENDING_STATE = "pending"

Outcome = Literal["green", "none", "failing", "pending", "unreadable", "refused"]


@dataclass(frozen=True)
class Check:
    """One check by name, with the page a person opens to read it."""

    name: str
    url: str


@dataclass(frozen=True)
class Picture:
    """What one poll saw, by state."""

    green: tuple[str, ...] = ()
    pending: tuple[str, ...] = ()
    failing: tuple[Check, ...] = ()

    @property
    def empty(self) -> bool:
        return not (self.green or self.pending or self.failing)

    def line(self) -> str:
        """The step-log line for this picture."""
        if self.empty:
            return "checks: none reported yet"
        return (
            f"checks: {len(self.green)} green · {len(self.pending)} pending"
            f"{_names(self.pending)} · {len(self.failing)} failing"
            f"{_names(tuple(check.name for check in self.failing))}"
        )


@dataclass(frozen=True)
class Verdict:
    """How the wait ended, the last picture it saw, and the error that ended it if one did."""

    outcome: Outcome
    picture: Picture = field(default_factory=Picture)
    error: GitHubError | None = None


def _names(names: Sequence[str]) -> str:
    return f" ({listed(names)})" if names else ""


def listed(names: Sequence[str]) -> str:
    """At most `MAX_LISTED` names, then how many more there are."""
    shown = ", ".join(names[:MAX_LISTED])
    more = len(names) - MAX_LISTED
    return f"{shown} and {more} more" if more > 0 else shown


def picture(runs: Sequence[CheckRun], statuses: Sequence[CommitStatus]) -> Picture:
    """Sort one poll's check runs and statuses into green, pending and failing."""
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
    return Picture(tuple(green), tuple(pending), tuple(failing))


def wait(
    target: Target, sha: str, wait_min: int, clock: Clock, log: Callable[[str], None]
) -> Verdict:
    """Poll until the checks of `sha` are all green, one fails, none come, or time is up."""
    start = clock.now()
    deadline = start + timedelta(minutes=wait_min)
    grace = start + timedelta(seconds=min(GRACE_SECONDS, wait_min * 60))
    last = Picture()
    seen_once = False
    unreadable = 0
    while True:
        try:
            runs = target.github.check_runs(target.owner, target.repo, sha)
            statuses = target.github.statuses(target.owner, target.repo, sha)
        except GitHubError as error:
            if not error.unreadable:
                return Verdict("refused", last, error)
            unreadable += 1
            log(f"poll unreadable ({unreadable}/{MAX_UNREADABLE}): {error.exchange}")
            if unreadable == MAX_UNREADABLE:
                return Verdict("unreadable", last, error)
        else:
            unreadable = 0
            seen = picture(runs, statuses)
            if seen != last or not seen_once:
                log(seen.line())
            last, seen_once = seen, True
            outcome = _judged(seen, grace_passed=clock.now() >= grace)
            if outcome is not None:
                return Verdict(outcome, seen)
        if clock.now() >= deadline:
            return Verdict("pending", last)
        clock.sleep(POLL_SECONDS)


def _judged(seen: Picture, *, grace_passed: bool) -> Outcome | None:
    """How one picture ends the wait, or `None` to keep waiting."""
    if seen.failing:
        return "failing"
    if seen.empty:
        return "none" if grace_passed else None
    return None if seen.pending else "green"
