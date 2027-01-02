"""The `pr.merge` kind: merge the Run's pull request once every check on its head is green.

`mode: manual` ends the row `done · merge left to a person` and asks GitHub nothing: the
setting for a repository whose base branch deploys on push.

Otherwise the row finds the open pull request `branch → base` and refuses it unless its head is
the commit at this worktree's HEAD, the commit this Run pushed. GitHub moves a pull request's
head a moment after a push, so a head that differs is read again every `HEAD_POLL_SECONDS`
for at most `HEAD_WAIT_SECONDS` before the refusal: a wait for a state GitHub has not reached,
not a retry, and no head but HEAD is ever checked or merged. None open, but one merged at
that same commit: `done · already merged`, so a `retry` after a merge is harmless; a merged
pull request of the same branch name at another commit is someone else's and is ignored. It
then waits for the checks of that commit (`pr_checks.wait`): the `required` names plus the
status checks the base branch's rules require must all report green. It merges with `method`,
passing the head sha it checked, so GitHub merges nothing the checks did not see, and deletes
the head branch when `delete_branch` is on (a failed delete is a log line).

A cancel kills no process here, so the row reads the Run's status before every poll (of the
head or of the checks) and once more just before the merge call: a Run that is no longer
`running` is never merged.

Every stop is an existing park, and `retry` re-runs the row from the top:

- checks still pending after `wait_min` (a required check that never reported included) →
  `timeout`, naming them;
- a failing check, or no check at all under `require_checks` → `verify_failed`, naming each
  failing check with its URL (a person re-runs a flaky job on GitHub, then retries);
- a pull request whose head is still not this Run's commit at the end of the head wait, or
  GitHub refusing the merge → `push_rejected`, quoting GitHub;
- five unreadable polls in a row, or anything GitHub refuses before the merge →
  `misconfigured`. `dependency` was the other candidate and does not fit: it is a Run waiting
  on another Run, with no row to retry.
"""

from __future__ import annotations

from datetime import timedelta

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
from orchestrator.domain.ports.run_status import RunStatusReader, RunStatusUnreadable
from orchestrator.domain.statuses import ParkKind
from orchestrator.domain.values import StepResult

KIND = "pr.merge"
MODE_KEY = "mode"
AUTO, MANUAL = "auto", "manual"
SHORT_SHA = 7
HEAD_WAIT_SECONDS = 120
HEAD_POLL_SECONDS = 5

LEFT = "merge left to a person"
ALREADY = "already merged"
BAD_MODE = "pr.merge: mode {value!r} is neither auto nor manual"
NO_STATUS = "StepPorts.run_status is not set: pr.merge needs the Run's status"
NO_HEAD = "pr.merge: the worktree has no commit at HEAD"
FINDING = "finding the pull request {branch} → {base}"
NO_PR = "no open pull request {branch} → {base} in {slug}"
NOT_OURS = "the pull request head {theirs} is not the commit this Run pushed ({ours})"
WAITING_HEAD = "> waiting for GitHub to show pull request #{n} at {sha}, at most {s} s"
HEAD_STOPPED = (
    "the Run is {status}: the wait for the pull request's head stopped and nothing was merged"
)
RULES = "> GET rules of {base}"
RULES_UNREADABLE = "{indent}rules unreadable, only the row's required checks apply: {message}"
FAILED = "checks failed on {sha}: {checks}"
NO_CHECK = "no check reported on {sha}"
PENDING = "checks still pending on {sha} after {n} min: {names}"
UNSETTLED = (
    "checks on {sha} were green but did not stay unchanged for {settle} s within {n} min: {names}"
)
NOTHING_YET = "none reported yet"
READING_CHECKS = "reading the checks of {sha}"
UNREADABLE = "{k} unreadable polls in a row"
STATUS_UNREADABLE = (
    "the Run's status could not be read for {k} polls in a row ({error}): nothing was merged"
)
STATUS_UNREADABLE_AT_MERGE = (
    "the Run's status could not be read just before the merge ({error}): nothing was merged"
)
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
        pr = _find(ctx, found, options, head, reader=reader, log=log)
        if not isinstance(pr, PullRequest):
            return pr
        stopped = _checks(ctx, found, pr, options, reader=reader, log=log)
        if stopped is not None:
            return stopped
        return _merge(ctx, found, pr, options, reader=reader, log=log)


def _find(  # noqa: PLR0913 — the row, its target, its options, HEAD, the status, the log
    ctx: StepContext,
    target: Target,
    options: Options,
    head: str,
    *,
    reader: RunStatusReader,
    log: Log,
) -> PullRequest | StepResult:
    """The open pull request `branch → base` at this Run's commit, or how the row ends."""
    github, branch, base = target.github, options.branch, options.base
    log(f"> GET open pulls {target.slug} {branch} → {base}; HEAD is {head}")
    try:
        found = _open(target, options)
        if found is not None:
            log(f"{INDENT}#{found.number} at {found.head_sha}")
            if found.head_sha == head:
                return found
            awaited = _await_head(ctx, target, options, head, found, reader=reader, log=log)
            if awaited is not None:
                return awaited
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


def _open(target: Target, options: Options) -> PullRequest | None:
    """The first open pull request `branch → base`; a `GitHubError` is the caller's."""
    pulls = target.github.pulls(target.owner, target.repo, options.branch, "open")
    return next((p for p in pulls if p.base == options.base), None)


def _await_head(  # noqa: PLR0913 — the row, its target, its options, HEAD, the status, the log
    ctx: StepContext,
    target: Target,
    options: Options,
    head: str,
    seen: PullRequest,
    *,
    reader: RunStatusReader,
    log: Log,
) -> PullRequest | StepResult | None:
    """Read the pull request again until GitHub shows it at HEAD; the park when it never does
    within the wait, `None` when it is no longer open. The wait is capped by sleeps as well as
    by time, so a clock that does not move cannot spin. An unreadable poll is tolerated as in
    `pr_checks.wait`; a `GitHubError` that ends the wait is the caller's."""
    clock = ctx.ports.clock
    log(WAITING_HEAD.format(n=seen.number, sha=head[:SHORT_SHA], s=HEAD_WAIT_SECONDS))
    deadline = clock.now() + timedelta(seconds=HEAD_WAIT_SECONDS)
    unreadable = 0
    for _ in range(HEAD_WAIT_SECONDS // HEAD_POLL_SECONDS):
        if clock.now() >= deadline:
            break
        clock.sleep(HEAD_POLL_SECONDS)
        try:
            now = _head_poll(ctx, target, options, reader, log)
        except (GitHubError, RunStatusUnreadable) as error:
            unreadable += 1
            ended = _unreadable_poll(ctx, error, unreadable, log)
            if ended is not None:
                return ended
            continue
        unreadable = 0
        if not isinstance(now, PullRequest):
            return now
        if (now.number, now.head_sha) != (seen.number, seen.head_sha):
            log(f"{INDENT}#{now.number} at {now.head_sha}")
        if now.head_sha == head:
            return now
        seen = now
    reason = NOT_OURS.format(theirs=seen.head_sha, ours=head)
    return github_step.park(ctx, "push_rejected", reason, log.lines)


def _head_poll(
    ctx: StepContext, target: Target, options: Options, reader: RunStatusReader, log: Log
) -> PullRequest | StepResult | None:
    """One poll of the head wait: the Run's status first, then the open pull request (`None`
    when there is none); the park when the Run is no longer `running`."""
    status = reader.status(ctx.attempt.run_id)
    if status != pr_checks.RUNNING:
        return github_step.park(ctx, "misconfigured", HEAD_STOPPED.format(status=status), log.lines)
    return _open(target, options)


def _unreadable_poll(
    ctx: StepContext, error: GitHubError | RunStatusUnreadable, count: int, log: Log
) -> StepResult | None:
    """Count one unreadable poll; `None` to wait on. A GitHub refusal that is not unreadable,
    or the last of `MAX_UNREADABLE` unreadable answers in a row, is raised to `_find`; the
    last of as many unreadable statuses parks."""
    if isinstance(error, GitHubError) and not error.unreadable:
        raise error
    k = pr_checks.MAX_UNREADABLE
    log(pr_checks.UNREADABLE_POLL.format(k=count, max=k, what=pr_checks.described(error)))
    if count < k:
        return None
    if isinstance(error, GitHubError):
        raise error
    reason = STATUS_UNREADABLE.format(k=k, error=error)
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
    stop = _stop(verdict, options, sha)
    return None if stop is None else github_step.park(ctx, stop[0], stop[1], log.lines)


def _stop(verdict: pr_checks.Verdict, options: Options, sha: str) -> tuple[ParkKind, str] | None:
    """The park a wait's verdict ends the row with, or `None` to merge."""
    seen, outcome = verdict.picture, verdict.outcome
    if outcome == "stopped":
        return "misconfigured", STOPPED.format(status=verdict.status)
    if outcome == "failing":
        checks = pr_checks.listed([f"{check.name} ({check.url})" for check in seen.failing])
        return "verify_failed", FAILED.format(sha=sha, checks=checks)
    if outcome == "none":
        return ("verify_failed", NO_CHECK.format(sha=sha)) if options.require_checks else None
    if outcome == "pending":
        return "timeout", _pending(seen, options, sha)
    if outcome in ("unreadable", "refused"):
        return "misconfigured", _unreadable(verdict, sha)
    return None


def _unreadable(verdict: pr_checks.Verdict, sha: str) -> str:
    """Why the wait could not read what it needed: the Run's status, or GitHub."""
    k = pr_checks.MAX_UNREADABLE
    if verdict.error is None:
        return STATUS_UNREADABLE.format(k=k, error=verdict.status_error)
    what = READING_CHECKS.format(sha=sha)
    if verdict.outcome == "unreadable":
        what = f"{what}: {UNREADABLE.format(k=k)}"
    return github_step.said(what, verdict.error)


def _pending(seen: pr_checks.Picture, options: Options, sha: str) -> str:
    """The timeout reason: what is pending, or green checks that never held still."""
    if seen.empty or seen.pending:
        names = pr_checks.listed(seen.pending) or NOTHING_YET
        return PENDING.format(sha=sha, n=options.wait_min, names=names)
    return UNSETTLED.format(
        sha=sha,
        settle=pr_checks.SETTLE_SECONDS,
        n=options.wait_min,
        names=pr_checks.listed(seen.green),
    )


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
    try:
        status = reader.status(ctx.attempt.run_id)
    except RunStatusUnreadable as error:
        reason = STATUS_UNREADABLE_AT_MERGE.format(error=error)
        return github_step.park(ctx, "misconfigured", reason, log.lines)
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
