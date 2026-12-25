"""The `pr.merge` kind: merge the branch's pull request once every check on its head is green.

`mode: manual` ends the row `done · merge left to a person` and asks GitHub nothing: the
setting for a repository whose base branch deploys on push.

Otherwise the row finds the open pull request from `branch` (none open, but one merged: `done
· already merged`, so a `retry` after a merge is harmless), waits for the checks of its head
commit (`pr_checks.wait`), and merges with `method`, passing the head sha it checked so that
GitHub merges nothing the checks did not see. Then it deletes the head branch on GitHub when
`delete_branch` is on; a failed delete is a log line.

Every stop is an existing park, and `retry` re-runs the row from the top:

- checks still pending after `wait_min` → `timeout`, naming them;
- a failing check, or no check at all under `require_checks` → `verify_failed`, naming each
  failing check with its URL (a person re-runs a flaky job on GitHub, then retries);
- GitHub refusing the merge (not mergeable, a conflict, a required review, a moved head) →
  `push_rejected`, quoting GitHub;
- five unreadable polls in a row, or anything GitHub refuses before the merge →
  `misconfigured`. `dependency` was the other candidate and does not fit: it is a Run waiting
  on another Run, with no row to retry.
"""

from __future__ import annotations

from dataclasses import dataclass

from orchestrator.application.steps import github_step, pr_checks
from orchestrator.application.steps.context import StepContext, require_env, resolved_text
from orchestrator.application.steps.github_step import Target
from orchestrator.application.steps.registry import register
from orchestrator.application.steps.step_log import INDENT, write_step_log
from orchestrator.domain.ports.github import GitHubError, PullRequest
from orchestrator.domain.values import StepResult

KIND = "pr.merge"

BRANCH_KEY = "branch"
MODE_KEY = "mode"
METHOD_KEY = "method"
REQUIRE_CHECKS_KEY = "require_checks"
DELETE_BRANCH_KEY = "delete_branch"
WAIT_MIN_KEY = "wait_min"

AUTO, MANUAL = "auto", "manual"
METHODS = ("merge", "squash", "rebase")
DEFAULT_WAIT_MIN = 60
SHORT_SHA = 7

LEFT = "merge left to a person"
ALREADY = "already merged"
BAD_MODE = "pr.merge: mode {value!r} is neither auto nor manual"
BAD_METHOD = "pr.merge: method {value!r} is not merge, squash or rebase"
BAD_FLAG = "pr.merge: {key} {value!r} is neither true nor false"
BAD_WAIT = "pr.merge: wait_min {value!r} is not a whole number of minutes"
NO_BRANCH = "pr.merge needs a branch"
FINDING = "finding the pull request from {branch}"
NO_PR = "no open pull request from {branch} in {slug}"
SEVERAL = "{k} open pull requests from {branch} in {slug}: pr.merge merges one"
FAILED = "checks failed on {sha}: {checks}"
NO_CHECK = "no check reported on {sha}"
PENDING = "checks still pending on {sha} after {n} min: {names}"
NOTHING_YET = "none reported yet"
READING_CHECKS = "reading the checks of {sha}"
UNREADABLE = "{k} unreadable polls in a row"
MERGING = "merging pull request #{n}"
MERGED = "merged {sha} into {base}"
KEPT = "branch {branch} kept: it is the base or the default branch"


@dataclass(frozen=True)
class Options:
    """The row's `with`, read and checked once."""

    branch: str
    method: str
    require_checks: bool
    delete_branch: bool
    wait_min: int


class Log:
    """The step log, rewritten on every line so a long wait can be read while it runs."""

    def __init__(self, ctx: StepContext) -> None:
        self._ctx = ctx
        self.lines: list[str] = []

    def __call__(self, line: str) -> None:
        self.lines.append(line)
        write_step_log(self._ctx, self.lines)


class PrMergeExecutor:
    """Wait for green checks on the pull request's head, then merge it."""

    def execute(self, ctx: StepContext) -> StepResult:
        mode = resolved_text(ctx.with_resolved, MODE_KEY) or AUTO
        if mode == MANUAL:
            return github_step.done(ctx, LEFT, [])
        found = github_step.target(ctx, KIND) if mode == AUTO else BAD_MODE.format(value=mode)
        options = read_options(ctx) if not isinstance(found, str) else found
        if isinstance(found, str) or isinstance(options, str):
            return github_step.park(ctx, "misconfigured", str(options), [])
        log = Log(ctx)
        pr = _find(ctx, found, options.branch, log)
        if not isinstance(pr, PullRequest):
            return pr
        stopped = _checks(ctx, found, pr, options, log)
        if stopped is not None:
            return stopped
        return _merge(ctx, found, pr, options, log)


def read_options(ctx: StepContext) -> Options | str:
    """The row's options, or the park reason naming the one that cannot be read."""
    resolved = ctx.with_resolved
    branch = resolved_text(resolved, BRANCH_KEY)
    if not branch:
        return NO_BRANCH
    method = resolved_text(resolved, METHOD_KEY) or METHODS[0]
    if method not in METHODS:
        return BAD_METHOD.format(value=method)
    flags: dict[str, bool] = {}
    for key in (REQUIRE_CHECKS_KEY, DELETE_BRANCH_KEY):
        value = github_step.flag(resolved, key, default=True)
        if value is None:
            return BAD_FLAG.format(key=key, value=resolved_text(resolved, key))
        flags[key] = value
    written = resolved_text(resolved, WAIT_MIN_KEY)
    wait_min = github_step.whole_number(written) if written else DEFAULT_WAIT_MIN
    if wait_min is None:
        return BAD_WAIT.format(value=written)
    return Options(branch, method, flags[REQUIRE_CHECKS_KEY], flags[DELETE_BRANCH_KEY], wait_min)


def _find(ctx: StepContext, target: Target, branch: str, log: Log) -> PullRequest | StepResult:
    """The one open pull request from `branch`, or how the row ends without one."""
    github = target.github
    log(f"> GET open pulls {target.slug} head {branch}")
    try:
        open_now = github.pulls(target.owner, target.repo, branch, "open")
        if len(open_now) == 1:
            log(f"{INDENT}#{open_now[0].number} → {open_now[0].base} at {open_now[0].head_sha}")
            return open_now[0]
        if open_now:
            reason = SEVERAL.format(k=len(open_now), branch=branch, slug=target.slug)
            return github_step.park(ctx, "misconfigured", reason, log.lines)
        log(f"{INDENT}none open; > GET closed pulls {target.slug} head {branch}")
        merged = [
            pr for pr in github.pulls(target.owner, target.repo, branch, "closed") if pr.merged
        ]
    except GitHubError as error:
        log.lines.extend(github_step.exchange_lines(error))
        reason = github_step.said(FINDING.format(branch=branch), error)
        return github_step.park(ctx, "misconfigured", reason, log.lines)
    if merged:
        return github_step.done(ctx, ALREADY, log.lines, output_ref=merged[0].url)
    return github_step.park(
        ctx, "misconfigured", NO_PR.format(branch=branch, slug=target.slug), log.lines
    )


def _checks(
    ctx: StepContext, target: Target, pr: PullRequest, options: Options, log: Log
) -> StepResult | None:
    """Wait for the head's checks; the park that ends the row, or `None` to merge."""
    sha = pr.head_sha[:SHORT_SHA]
    log(f"> waiting for the checks of {sha}, at most {options.wait_min} min")
    verdict = pr_checks.wait(target, pr.head_sha, options.wait_min, ctx.ports.clock, log)
    seen = verdict.picture
    if verdict.outcome == "failing":
        checks = pr_checks.listed([f"{check.name} ({check.url})" for check in seen.failing])
        return github_step.park(
            ctx, "verify_failed", FAILED.format(sha=sha, checks=checks), log.lines
        )
    if verdict.outcome == "none" and options.require_checks:
        return github_step.park(ctx, "verify_failed", NO_CHECK.format(sha=sha), log.lines)
    if verdict.outcome == "pending":
        names = pr_checks.listed(seen.pending) or NOTHING_YET
        reason = PENDING.format(sha=sha, n=options.wait_min, names=names)
        return github_step.park(ctx, "timeout", reason, log.lines)
    if verdict.error is not None:
        what = READING_CHECKS.format(sha=sha)
        if verdict.outcome == "unreadable":
            what = f"{what}: {UNREADABLE.format(k=pr_checks.MAX_UNREADABLE)}"
        return github_step.park(
            ctx, "misconfigured", github_step.said(what, verdict.error), log.lines
        )
    return None


def _merge(
    ctx: StepContext, target: Target, pr: PullRequest, options: Options, log: Log
) -> StepResult:
    """Merge at the checked sha, then delete the head branch when the row asks for it."""
    log(f"> PUT merge pull #{pr.number} {options.method} at {pr.head_sha[:SHORT_SHA]}")
    try:
        merged = target.github.merge_pull(
            target.owner, target.repo, pr.number, sha=pr.head_sha, method=options.method
        )
    except GitHubError as error:
        log.lines.extend(github_step.exchange_lines(error))
        reason = github_step.said(MERGING.format(n=pr.number), error)
        return github_step.park(ctx, "push_rejected", reason, log.lines)
    log(f"{INDENT}{merged}")
    if options.delete_branch:
        _delete(ctx, target, pr, options.branch, log)
    reason = MERGED.format(sha=merged[:SHORT_SHA], base=pr.base)
    return github_step.done(ctx, reason, log.lines, output_ref=pr.url)


def _delete(ctx: StepContext, target: Target, pr: PullRequest, branch: str, log: Log) -> None:
    """Delete the merged head on GitHub; never the base, never the default branch."""
    if branch in (pr.base, require_env(ctx).default_branch):
        log(KEPT.format(branch=branch))
        return
    log(f"> DELETE branch {branch}")
    try:
        target.github.delete_branch(target.owner, target.repo, branch)
    except GitHubError as error:
        log.lines.extend(github_step.exchange_lines(error))
        log(f"{INDENT}not deleted: {error.message}")
        return
    log(f"{INDENT}deleted")


register(KIND, PrMergeExecutor())
