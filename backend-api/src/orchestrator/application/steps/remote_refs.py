"""Fresh remote-tracking refs before a `shell` or `agent` row runs (issue #53, AD-5, AD-14).

A Run's worktrees share their refs with the base clone, and the base clone is fetched by the
`git.worktree` row only. A row that reads `origin/*` — a `run:` check diffing the base branch
against a spec branch, an agent asked to trial-merge one — would otherwise judge the remote
as it stood when the Run started, and an Operator's `retry` after fixing the remote could
never clear the stop. The row cannot fetch for itself: a harness or `shell` process never
holds `GITHUB_TOKEN` (hard rule 5), so the engine does it here, with the instance credential,
once per execution of the row.

`fetch_base` brings every head of the origin into `refs/remotes/origin/*`; it moves no local
branch and touches no worktree. A failure parks `misconfigured` with git's own (redacted)
output, the same shape `git.worktree` parks a failed fetch with; nothing retries it (hard
rule 7), and the Operator's `retry` re-runs the row, this fetch included.
"""

from __future__ import annotations

from orchestrator.application.steps.context import StepContext
from orchestrator.domain.ports.git import GitError
from orchestrator.domain.values import Park, StepResult

#: What a failed fetch before the row parks with; git's output travels in `output_ref`.
REFRESH_FAILED = "remote refs fetch failed"


def refresh(ctx: StepContext) -> StepResult | None:
    """Fetch the origin into the Run's base clone; `None` when done or when there is none.

    A row reached before `git.worktree` (no `cwd`) or without a resolved environment has no
    base clone to read from, so there is nothing stale to refresh.
    """
    env = ctx.ports.run_env
    if env is None or ctx.cwd is None:
        return None
    try:
        ctx.ports.git.fetch_base(env.base_dir(ctx.ports.work_dir), env.default_branch)
    except GitError as error:
        return StepResult(
            status="error",
            gate=ctx.row.gate,
            output_ref=error.output,
            reason=REFRESH_FAILED,
            park=Park(kind="misconfigured", reason=REFRESH_FAILED, path=ctx.row.path),
        )
    return None
