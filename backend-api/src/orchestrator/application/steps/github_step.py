"""What the three GitHub kinds (`issue.read`, `pr.open`, `pr.merge`) share.

The repository is read off the Run's own URL with `pr.link`'s pattern, so the two kinds can
never disagree on which URLs are GitHub's. Anything else parks `misconfigured` with a reason
naming the kind: these kinds exist to act on GitHub, so a Run on another host that reaches
one is configured wrongly, unlike `pr.link`, which only links.

GitHub's own words go into the park reason, quoted and bounded; the whole exchange goes into
the step log. The token is the adapter's and never reaches either (AD-5).
"""

from __future__ import annotations

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Any

from orchestrator.application.steps.context import StepContext, require_env, resolved_text
from orchestrator.application.steps.pr_link import GITHUB_URL
from orchestrator.application.steps.step_log import INDENT, write_step_log
from orchestrator.domain.ports.github import GitHub, GitHubError
from orchestrator.domain.statuses import ParkKind
from orchestrator.domain.values import Park, StepResult

NOT_GITHUB = (
    "{kind} needs a GitHub repository: {url} is neither https://github.com/<owner>/<repo> "
    "nor git@github.com:<owner>/<repo>"
)
NO_PORT = "StepPorts.github is not set: {kind} needs the GitHub port"
#: A refusal: GitHub answered, and said no.
REFUSED = '{what}: GitHub answered {status}: "{message}"'
#: No usable answer at all.
UNREADABLE = '{what}: GitHub unreadable: "{message}"'
MAX_MESSAGE = 300
TRUE_WORDS = frozenset({"true", "yes", "on", "1"})
FALSE_WORDS = frozenset({"false", "no", "off", "0"})
WHOLE_NUMBER = re.compile(r"^\d+$")


@dataclass(frozen=True)
class Target:
    """The repository a GitHub kind acts on, and the port it acts through."""

    owner: str
    repo: str
    github: GitHub

    @property
    def slug(self) -> str:
        return f"{self.owner}/{self.repo}"


def target(ctx: StepContext, kind: str) -> Target | str:
    """The Run's GitHub repository, or the park reason saying it has none."""
    url = require_env(ctx).repository_url
    matched = GITHUB_URL.match(url)
    if matched is None:
        return NOT_GITHUB.format(kind=kind, url=url)
    if ctx.ports.github is None:
        raise RuntimeError(NO_PORT.format(kind=kind))
    return Target(owner=matched["owner"], repo=matched["repo"], github=ctx.ports.github)


def said(what: str, error: GitHubError) -> str:
    """The park reason for a failed call: GitHub's message, quoted and bounded."""
    message = " ".join(error.message.split())
    if len(message) > MAX_MESSAGE:
        message = message[: MAX_MESSAGE - 1] + "…"
    if error.status is None:
        return UNREADABLE.format(what=what, message=message)
    return REFUSED.format(what=what, status=error.status, message=message)


def exchange_lines(error: GitHubError) -> list[str]:
    """The failed exchange as step-log lines."""
    return [f"{INDENT}{line}" for line in error.exchange.splitlines()]


def park(ctx: StepContext, kind: ParkKind, reason: str, lines: Sequence[str]) -> StepResult:
    """Row `error`, the Run parked on `kind`, and the log written with `reason` last."""
    return StepResult(
        status="error",
        gate=ctx.row.gate,
        reason=reason,
        log_path=write_step_log(ctx, [*lines, f"parked {kind}: {reason}"]),
        park=Park(kind=kind, reason=reason, path=ctx.row.path),
    )


def done(
    ctx: StepContext, reason: str, lines: Sequence[str], output_ref: str | None = None
) -> StepResult:
    """Row `done`, with its reason as the log's last line."""
    return StepResult(
        status="done",
        gate=ctx.row.gate,
        reason=reason,
        output_ref=output_ref,
        log_path=write_step_log(ctx, [*lines, reason]),
    )


def whole_number(value: object) -> int | None:
    """A positive whole number written as an int or as its digits, else `None`."""
    if isinstance(value, bool):
        return None
    text = str(value).strip()
    if not WHOLE_NUMBER.match(text) or int(text) == 0:
        return None
    return int(text)


def flag(resolved: Mapping[str, Any], key: str, default: bool) -> bool | None:
    """A yes/no `with` value; absent or blank is `default`, anything unreadable `None`."""
    value = resolved.get(key)
    if isinstance(value, bool):
        return value
    text = resolved_text(resolved, key).lower()
    if not text:
        return default
    if text in TRUE_WORDS:
        return True
    if text in FALSE_WORDS:
        return False
    return None
