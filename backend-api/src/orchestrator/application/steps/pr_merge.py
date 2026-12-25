"""The `pr.merge` kind: merge the Run's pull request once every check on its head is green.

`mode: manual` ends the row `done · merge left to a person` and asks GitHub nothing: the
setting for a repository whose base branch deploys on push.

Otherwise the row finds the open pull request `branch → base` and refuses it unless its head is
the commit at this worktree's HEAD, the commit this Run pushed. None open, but one merged at
that same commit: `done · already merged`, so a `retry` after a merge is harmless; a merged
pull request of the same branch name at another commit is someone else's and is ignored. It
then waits for the checks of that commit (`pr_checks.wait`): the `required` names plus the
status checks the base branch's rules require must all report green. It merges with `method`,
passing the head sha it checked, so GitHub merges nothing the checks did not see, and deletes
the head branch when `delete_branch` is on (a failed delete is a log line).

A cancel kills no process here, so the row reads the Run's status before every poll and once
more just before the merge call: a Run that is no longer `running` is never merged.

Every stop is an existing park, and `retry` re-runs the row from the top:

- checks still pending after `wait_min` (a required check that never reported included) →
  `timeout`, naming them;
- a failing check, or no check at all under `require_checks` → `verify_failed`, naming each
  failing check with its URL (a person re-runs a flaky job on GitHub, then retries);
- a pull request whose head is not this Run's commit, or GitHub refusing the merge →
  `push_rejected`, quoting GitHub;
- five unreadable polls in a row, or anything GitHub refuses before the merge →
  `misconfigured`. `dependency` was the other candidate and does not fit: it is a Run waiting
  on another Run, with no row to retry.
"""

from __future__ import annotations

from orchestrator.application.steps import github_step, pr_checks
from orchestrator.application.steps.context import (
    StepContext,
    require_cwd,
    require_env,
    resolved_text,
)
from orchestrator.application.steps.github_step import Target
from orchestrator.application.steps.pr_merge_options import Options, read_options
from orchestrator.application.steps.registry import register
from orchestrator.application.steps.step_log import INDENT, write_step_log
from orchestrator.domain.ports.github import GitHubError, PullRequest
from orchestrator.domain.ports.run_status import RunStatusReader
from orchestrator.domain.values import StepResult

KIND = "pr.merge"
MODE_KEY = "mode"
AUTO, MANUAL = "auto", "manual"
SHORT_SHA = 7

LEFT = "merge left to a person"
ALREADY = "already merged"
BAD_MODE = "pr.merge: mode {value!r} is neither auto nor manual"
NO_STATUS = "StepPorts.run_status is not set: pr.merge needs the Run's status"
NO_HEAD = "pr.merge: the worktree has no commit at HEAD"
FINDING = "finding the pull request {branch} → {base}"
NO_PR = "no open pull request {branch} → {base} in {slug}"
NOT_OURS = "the pull request head {theirs} is not the commit this Run pushed ({ours})"
RULES = "> GET rules of {base}"
RULES_UNREADABLE = "{indent}rules unreadable, only the row's required checks apply: {message}"
FAILED = "checks failed on {sha}: {checks}"
NO_CHECK = "no check reported on {sha}"
PENDING = "checks still pending on {sha} after {n} min: {names}"
NOTHING_YET = "none reported yet"
READING_CHECKS = "reading the checks of {sha}"
UNREADABLE = "{k} unreadable polls in a row"
STOPPED = "the Run is {status}: the checks wait stopped and nothing was merged"
MERGING = "merging pull request #{n}"
MERGED = "merged {sha} into {base}"
KEPT = "branch {branch} kept: it is the base or the default branch"


class Log:
    """The step log, rewritten on every line so a long wait can be read while it runs."""

    def __init__(self, ctx: StepContext) -> None:
        self._ctx = ctx
        self.lines: list[str] = []

    def __call__(self, line: str) -> None:
        self.lines.append(line)
        write_step_log(self._ctx, self.lines)


class PrMergeExecutor:
    """Wait for green checks on this Run's pull request, then merge it."""

    def execute(self, ctx: StepContext) -> StepResult:
        mode = resolved_text(ctx.with_resolved, MODE_KEY) or AUTO
        if mode == MANUAL:
            return github_step.done(ctx, LEFT, [])
        found = github_step.target(ctx, KIND) if mode == AUTO else BAD_MODE.format(value=mode)
        options = read_options(ctx) if not isinstance(found, str) else found
        if isinstance(found, str) or isinstance(options, str):
            return github_step.park(ctx, "misconfigured", str(options), [])
        reader = ctx.ports.run_status
        if reader is None:
            raise RuntimeError(NO_STATUS)
        head = ctx.ports.git.head_sha(require_cwd(ctx))
        if not head:
            return github_step.park(ctx, "misconfigured", NO_HEAD, [])
        log = Log(ctx)
        pr = _find(ctx, found, options, head, log)
        if not isinstance(pr, PullRequest):
            return pr
        stopped = _checks(ctx, found, pr, options, reader=reader, log=log)
        if stopped is not None:
            return stopped
        return _merge(ctx, found, pr, options, reader=reader, log=log)


def _find(
    ctx: StepContext, target: Target, options: Options, head: str, log: Log
) -> PullRequest | StepResult:
    """The open pull request `branch → base` at this Run's commit, or how the row ends."""
    github, branch, base = target.github, options.branch, options.base
    log(f"> GET open pulls {target.slug} {branch} → {base}; HEAD is {head}")
    try:
        found = [
            p for p in github.pulls(target.owner, target.repo, branch, "open") if p.base == base
        ]
        if found:
            log(f"{INDENT}#{found[0].number} at {found[0].head_sha}")
            if found[0].head_sha != head:
                reason = NOT_OURS.format(theirs=found[0].head_sha, ours=head)
                return github_step.park(ctx, "push_rejected", reason, log.lines)
            return found[0]
        log(f"{INDENT}none open; > GET closed pulls {target.slug} head {branch}")
        closed = github.pulls(target.owner, target.repo, branch, "closed")
    except GitHubError as error:
        log.lines.extend(github_step.exchange_lines(error))
        reason = github_step.said(FINDING.format(branch=branch, base=base), error)
        return github_step.park(ctx, "misconfigured", reason, log.lines)
    ours = [p for p in closed if p.merged and p.base == base and p.head_sha == head]
    if ours:
        return github_step.done(ctx, ALREADY, log.lines, output_ref=ours[0].url)
    reason = NO_PR.format(branch=branch, base=base, slug=target.slug)
    return github_step.park(ctx, "misconfigured", reason, log.lines)


def _required(target: Target, options: Options, log: Log) -> tuple[str, ...]:
    """The row's required checks plus those the base branch's rules require."""
    log(RULES.format(base=options.base))
    try:
        ruled = target.github.required_checks(target.owner, target.repo, options.base)
    except GitHubError as error:
        log(RULES_UNREADABLE.format(indent=INDENT, message=error.message))
        ruled = ()
    required = tuple(dict.fromkeys((*options.required, *ruled)))
    log(f"{INDENT}required: {', '.join(required) or 'none'}")
    return required


def _checks(  # noqa: PLR0913 — the row, its pull request, its options, the status, the log
    ctx: StepContext,
    target: Target,
    pr: PullRequest,
    options: Options,
    *,
    reader: RunStatusReader,
    log: Log,
) -> StepResult | None:
    """Wait for the head's checks; the park that ends the row, or `None` to merge."""
    sha = pr.head_sha[:SHORT_SHA]
    watch = pr_checks.Watch(
        target=target,
        sha=pr.head_sha,
        required=_required(target, options, log),
        run_status=lambda: reader.status(ctx.attempt.run_id),
    )
    log(f"> waiting for the checks of {sha}, at most {options.wait_min} min")
    verdict = pr_checks.wait(watch, options.wait_min, ctx.ports.clock, log)
    seen = verdict.picture
    if verdict.outcome == "stopped":
        return github_step.park(
            ctx, "misconfigured", STOPPED.format(status=verdict.status), log.lines
        )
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


def _merge(  # noqa: PLR0913 — the row, its pull request, its options, the status, the log
    ctx: StepContext,
    target: Target,
    pr: PullRequest,
    options: Options,
    *,
    reader: RunStatusReader,
    log: Log,
) -> StepResult:
    """Merge at the checked sha unless the Run stopped meanwhile, then delete the head."""
    status = reader.status(ctx.attempt.run_id)
    if status != pr_checks.RUNNING:
        return github_step.park(ctx, "misconfigured", STOPPED.format(status=status), log.lines)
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
