"""The `git.sync` kind: bring this Run's branch up to date, or say why there is nothing to
do (AD-14, FR-10).

Three outcomes, and each is a different fact about the branch rather than a different degree
of failure:

- **No upstream is a no-op, not an error.** A branch this Run created and has not pushed has
  none, and a Template with a Story loop syncs before every Story — so refusing here would
  park every first Story
  of every new epic branch. AD-14 states it: `Git.sync` is a recorded no-op when
  `rev-parse --abbrev-ref @{upstream}` fails. The port answers `None`, and the row is `done`
  with the reason the Operator reads.
- **A fast-forward is the whole of "sync".** No merge, no rebase, no `--force`: what this row
  does is take what the remote already has.
- **A history that will not fast-forward parks `push_rejected`** (AD-13 names that park for
  exactly this: "`push_rejected` also carries `sync: branch diverged`"). Someone else moved
  the branch, and resolving that is a person's decision, not this system's. Only a failure
  the adapter marked `diverged` says so; any other quotes the line git names the cause on (#135).

`retry` re-runs the row whole; there is no half-done state to resume from, which is why this
executor reads nothing off `ctx.resume_signal`.

The git output travels in `output_ref` rather than in the reason: the reason is the sentence
AD-13 fixes, and the output is what the Operator reads next to it. It is already redacted by
the adapter (AD-5), so storing it verbatim cannot leak a credential.
"""

from __future__ import annotations

from orchestrator.application.steps.context import (
    StepContext,
    require_cwd,
    require_env,
    resolved_text,
)
from orchestrator.application.steps.registry import register
from orchestrator.application.steps.step_log import (
    GitRecorder,
    head_or_none,
    logged,
    refs_line,
)
from orchestrator.domain.ports.git import GitError
from orchestrator.domain.values import Park, StepResult

#: The kind this module implements (AD-9: named here, beside the executor, or nowhere).
KIND = "git.sync"

#: What a branch with no upstream records, and ends `done` with (AD-14).
NO_UPSTREAM = "no upstream · no-op"

#: What a history that will not fast-forward parks the Run with (AD-13).
DIVERGED = "sync: branch diverged"
#: The same stop when git was stopped for outliving its timeout rather than refused (issue
#: #108); the park kind is unchanged (AD-13).
TIMED_OUT = "sync timed out after {seconds} s"
#: Any other failure, named by what git reported (issue #135); the park kind is unchanged.
FAILED = "sync failed: {line}"
#: How much of git's line a reason quotes; the whole output stays in `output_ref`.
MAX_LINE = 300

#: What a Run whose worktree the environment does not know is reported as. `git.worktree`
#: records every worktree it opens, so this is a bug in that record rather than in the branch.
UNKNOWN_WORKTREE = "no recorded worktree for {path}"


class GitSyncExecutor:
    """Fetch and fast-forward the branch this Run's worktree is on."""

    def execute(self, ctx: StepContext) -> StepResult:
        return logged(ctx, _sync)


def _sync(ctx: StepContext, recorder: GitRecorder) -> StepResult:
    env = require_env(ctx)
    worktree = require_cwd(ctx)
    recorded = env.worktree_at(ctx.cwd)
    if recorded is None:
        raise RuntimeError(UNKNOWN_WORKTREE.format(path=ctx.cwd))
    before = head_or_none(ctx.ports.git, worktree)
    try:
        output = ctx.ports.git.sync(worktree, recorded.branch)
    except GitError as error:
        reason = sync_failed(error)
        return StepResult(
            status="error",
            gate=ctx.row.gate,
            output_ref=error.output,
            reason=reason,
            park=Park(kind="push_rejected", reason=reason, path=ctx.row.path),
        )
    branch = resolved_text(ctx.with_resolved, "branch") or recorded.branch
    moved = refs_line(before, head_or_none(ctx.ports.git, worktree), branch)
    if moved is not None:
        recorder.lines.append(moved)
    if output is None:
        return StepResult(status="done", gate=ctx.row.gate, reason=NO_UPSTREAM)
    return StepResult(status="done", gate=ctx.row.gate, output_ref=output)


def sync_failed(error: GitError) -> str:
    """`TIMED_OUT`, `DIVERGED` for a refused fast-forward, else the line git names the cause on."""
    if error.timeout_seconds is not None:
        return TIMED_OUT.format(seconds=error.timeout_seconds)
    if error.diverged:
        return DIVERGED
    return FAILED.format(line=last_line(error.output))


def last_line(output: str) -> str:
    """The line of git's (redacted) output that names the cause, cut at `MAX_LINE` characters.

    Git prints the cause first and ends on boilerplate ("Could not read from remote
    repository.", "failed to push some refs to ..."), so the last line is the wrong one to
    quote: the first `fatal:` line, else the first `error:` line, else the last non-empty line.
    Leading whitespace is ignored; an empty output quotes nothing.
    """
    lines = [line.strip() for line in output.splitlines() if line.strip()]
    causes = [line for line in lines if line.startswith("fatal:")] or [
        line for line in lines if line.startswith("error:")
    ]
    line = causes[0] if causes else (lines[-1] if lines else "")
    return line if len(line) <= MAX_LINE else line[: MAX_LINE - 1] + "…"


register(KIND, GitSyncExecutor())
