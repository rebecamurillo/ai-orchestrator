"""The `git.worktree` kind: the worktree a Run works in, and nothing else (AD-14, FR-9).

Three things happen here, in this order, and each of them is a rule rather than a step of a
recipe:

**The base clone is ensured, never assumed.** `/work/{project}/{repo}/base` may not exist —
a Repository registered but never checked — and it may be stale. `base_exists` decides
between a clone and a fetch without either one touching the filesystem itself (AD-14).

**A worktree that is already there is reused; a leftover in it is kept, not refused** (AD-14,
amended by the Operator on issue #142, 2027-01-01). A dirty worktree no running Run holds is
staged at the root and committed as `LEFTOVER_MESSAGE`, then reused like a clean one. It is
still refused `misconfigured` with `DIRTY` in five cases:

- a merge is in progress or the index holds unmerged paths;
- a rebase is in progress, or HEAD is detached (`BLOCKED`): the commit would succeed and
  leave the branch where it was, and `git.push` pushes the branch by name, so the leftover
  and everything after it would never reach the origin. A cherry-pick or a revert in
  progress is not refused: the commit completes it on the branch;
- a leftover path is a tracked test file `test_globs` matches, modified, deleted or renamed
  (`CHANGED_TEST`): this row is in no frame, so its anchor set holds no frozen test, and no
  later check reads an uncommitted edit swept into the commit (hard rule 1). A new test is
  free;
- a leftover path is a protected anchor;
- that commit fails (git's output in `output_ref`).

Those are states an Operator has to look at, and nothing here deletes a file or re-creates a
worktree. **Submodule state is not part of the question**
(AD-14, ratified 2026-09-24, H7): a hub Run advances each member onto the initiative branch
and never commits the gitlink move, so an advanced submodule is a permanent, intended
divergence rather than dirt, and the check asks `status(ignore_submodules=True)`.

**Whether this Run created the branch is decided once, here.** `branch_exists(origin/{branch})`
answers it: an existing branch is checked out and tracks its origin, an absent one is created
from `origin/{base}`. `git.push` reads the answer back off `run.worktrees[]` to decide `-u`,
and `cancel` reads it to decide whether deleting the branch is safe (AD-13) — so a second
opinion later would be a second, disagreeing answer.

**`mode: attach` changes exactly one thing: which branch is brought up to date first.** The
planner hands an attach row the branch by its exact name rather than a fresh ordinal of it
(AD-7, `templates/branches.py`), and AD-7 asks for that branch "at its origin head" — so the
base clone is fetched *for the declared branch* instead of for the row's `base`, and
everything after it is the ordinary path: the branch the origin holds is checked out, one it
does not is created at `origin/{base}`, and a worktree already there is reused as above.
A branch the row did not create is then fast-forwarded to `origin/{branch}` with `Git.sync`:
neither a reused worktree nor `worktree_add` moves it on its own. One that cannot be
fast-forwarded is left as it is and the row is still `done`, with `LEFT_AS_IS` in its reason
and git's output in `output_ref`. It does not park: a build Run's per-story `git.merge` row
absorbs a diverged branch, and `git.push` parks on one that is still diverged. What
`Git.sync` printed on success is the row's `output_ref` too.
Sharing the branch across Runs is the point of the mode (AD-14 waives the fresh-branch
guarantee for these frames); AD-12's `{repository_id}:{branch}` partition is what keeps two
of them from writing it at once.

**No install runs here** (Operator decision, 2026-09-27, superseding the AD-14 sentence
that put it inside this kind): the Repository's `install_command` is a `setup` row the
template declares — `run: "{{repository.install_command}}"` — so what a Run executes is
readable off its template, and a Repository that declares no command plans that row
`skipped` rather than running an invisible nothing. The hidden run this replaces also ran
*in addition to* the declared `setup` rows the shipped templates already carried, so every
install executed twice.

The Run's own columns — `worktree_path`, `worktrees[]` — are returned as `RunUpdates` and
written by `apply_step_result` (AD-8). Nothing here writes a status or a Run.

**A git command that fails for a git reason is `error`, never an unhandled exception.** The
clone/fetch and the branch/worktree checks each run inside their own `try`, and a `GitError`
parks `misconfigured` with git's own (redacted) output — the same shape `git.commit`,
`git.submodule`, `git.push` and `git.sync` park with. Letting one through would reach the
executor registry's own catch-all instead, which reports only the exception's class name and
sends the Operator to `docker compose logs` for the reason it already had.
"""

from __future__ import annotations

from dataclasses import dataclass
from pathlib import Path

import structlog

from orchestrator.application.rules import porcelain
from orchestrator.application.rules.merge_conflict import unmerged_paths
from orchestrator.application.rules.protected_paths import ADDED, UNTRACKED
from orchestrator.application.rules.push_anchors import is_test
from orchestrator.application.steps import ATTACH_MODE, WORKTREE_MODE_KEY, records
from orchestrator.application.steps.context import (
    RunEnvironment,
    StepContext,
    require_env,
    require_workspace,
)
from orchestrator.application.steps.registry import register
from orchestrator.application.steps.step_log import logged
from orchestrator.domain.entities.run_records import ROOT_PATH
from orchestrator.domain.ports.git import GitError
from orchestrator.domain.ports.git_commit_blocker import (
    DETACHED_HEAD,
    REBASE_IN_PROGRESS,
    CommitBlocker,
)
from orchestrator.domain.values import Park, RunUpdates, StepResult, Worktree

log = structlog.get_logger(__name__)

#: The kind this module implements (AD-9: named here, beside the executor, or nowhere).
KIND = "git.worktree"

#: Two of the three `with` keys `KIND_META` admits on this kind. The third, `mode`, and its
#: one value come from the kind table itself rather than being spelled again here, because
#: the planner judges that same token (AD-9: a kind's vocabulary is named once or nowhere).
BASE_KEY = "base"
BRANCH_KEY = "branch"

#: The path a `Workspace` is asked about to learn whether its own root is there at all.
ROOT = "."

#: The reasons this row leaves, each read by the acceptance criterion that names it.
REUSED = "reused worktree"
DIRTY = "worktree dirty: {path}"
#: The subject of the commit that keeps an ended Run's leftover on its branch (AD-14, #142).
LEFTOVER_MESSAGE = "wip: leftover of an earlier run (orchestrator)"
#: Joined onto `REUSED` when a leftover was committed before the reuse.
LEFTOVER_COMMITTED = "leftover committed ({n} files)"
#: Joined onto `DIRTY` when a commit would not move the branch `git.push` pushes by name.
BLOCKED: dict[CommitBlocker, str] = {
    REBASE_IN_PROGRESS: "a rebase is in progress",
    DETACHED_HEAD: "HEAD is detached",
}
#: Joined onto `DIRTY` when a leftover changes an existing test: the checkout row is in no
#: frame, so no frozen test is in its anchor set and no later check would read the change.
CHANGED_TEST = "existing test changed: {path}"
#: AD-14 backstop: another Run holds the same (repository, branch) partition (story 5-1).
HELD_BY = "branch held by {run}"
#: What a failed clone or fetch of the base parks with. Git's own (redacted) output travels
#: in `output_ref`, the same split every other git kind's park uses — a row never leaves an
#: unhandled `GitError` for the executor registry's own catch-all, which reports only the
#: exception's class name.
BASE_CLONE_FAILED = "base clone failed"
#: The fetch of a base clone that is already there; a different failure from the clone (#135).
BASE_FETCH_FAILED = "base fetch failed"
#: What a failed `branch_exists`, `worktree_add` or dirty-check `status` parks with.
WORKTREE_OPEN_FAILED = "worktree open failed"
#: The same two stops when git was stopped for outliving its timeout rather than refused, as
#: `git.submodule` names it (issue #108); the park kind is unchanged (AD-13).
BASE_CLONE_TIMED_OUT = "base clone timed out after {seconds} s"
WORKTREE_OPEN_TIMED_OUT = "worktree open timed out after {seconds} s"
#: What an attached branch that `Git.sync` could not fast-forward is `done` with. The row does
#: not name a cause: a diverged history and a failed fetch read the same here, and git's own
#: output in `output_ref` tells them apart.
LEFT_AS_IS = "not fast-forwarded to origin/{branch}, left as it is"
#: `LEFT_AS_IS` when the catch-up was stopped for outliving its timeout (issue #135).
CATCH_UP_TIMED_OUT = "timed out after {seconds} s"


@dataclass(frozen=True)
class _Opened:
    """What opening the worktree settled: who created the branch, and what to say about it."""

    created_branch: bool
    #: `REUSED` (with the leftover it committed, if any) when the worktree was already there,
    #: `None` when this row made it.
    reason: str | None


@dataclass(frozen=True)
class _CatchUp:
    """What bringing an attached branch to its origin head left behind."""

    #: What git printed: the fetch and fast-forward, or the reason it could not move the branch.
    output: str | None
    left_as_is: bool
    timeout_seconds: int | None = None


class GitWorktreeExecutor:
    """Ensure the base clone, then the worktree — the install is the template's own row."""

    def execute(self, ctx: StepContext) -> StepResult:
        return logged(ctx, lambda inner, _recorder: _worktree(inner))


def _worktree(ctx: StepContext) -> StepResult:
    env = require_env(ctx)
    # AD-14 backstop: a race between pre-flight passing and this row executing may have
    # put another Run on the same (repository, branch) partition (story 5-1). Refuse
    # rather than clobbering the other Run's worktree.
    if env.held_by_label is not None:
        reason = HELD_BY.format(run=env.held_by_label)
        return StepResult(
            status="error",
            gate=ctx.row.gate,
            reason=reason,
            park=Park(kind="misconfigured", reason=reason, path=ctx.row.path),
        )
    branch = str(ctx.with_resolved[BRANCH_KEY])
    base = str(ctx.with_resolved[BASE_KEY])
    attached = ctx.with_resolved.get(WORKTREE_MODE_KEY) == ATTACH_MODE
    worktree = env.worktree_dir(ctx.ports.work_dir, branch)
    ensured = _ensure_base(ctx, env, branch if attached else base)
    if ensured is not None:
        return ensured
    opened = _open_worktree(ctx, env, branch=branch, base=base)
    if isinstance(opened, StepResult):
        return opened
    updates = _run_updates(env, worktree, branch, created_branch=opened.created_branch)
    done_reason = opened.reason
    output: str | None = None
    if attached and not opened.created_branch:
        caught_up = _catch_up(ctx, worktree, branch)
        output = caught_up.output
        if caught_up.left_as_is:
            done_reason = LEFT_AS_IS.format(branch=branch)
            if caught_up.timeout_seconds is not None:
                timed_out = CATCH_UP_TIMED_OUT.format(seconds=caught_up.timeout_seconds)
                done_reason = f"{done_reason} · {timed_out}"
            if opened.reason is not None:
                done_reason = f"{opened.reason} · {done_reason}"
    return StepResult(
        status="done", gate=ctx.row.gate, reason=done_reason, output_ref=output, run_updates=updates
    )


def _ensure_base(ctx: StepContext, env: RunEnvironment, branch: str) -> StepResult | None:
    """Clone the base when it is not there, and bring it up to date when it is (AD-14).

    `branch` is the row's `base` on the ordinary path and the *declared* branch on the
    attach path — the branch the worktree is about to be put on, which AD-7 wants at its
    origin head. `fetch_base` brings every head up to date either way and then points the
    base clone's own `HEAD` at the one named, so naming the attach branch is what makes "at
    its origin head" a statement about this row rather than a coincidence of the refspec.

    A clone or fetch can fail for a git reason — a network blip, a revoked token, a server
    gone away — and that is `error` + park here, never an exception this function lets
    through: `None` back is "went fine", the same shape `_open_worktree` answers with.
    """
    git, base_dir = ctx.ports.git, env.base_dir(ctx.ports.work_dir)
    exists = git.base_exists(base_dir)
    try:
        if exists:
            git.fetch_base(base_dir, branch)
        else:
            git.clone_base(env.repository_url, base_dir)
    except GitError as error:
        failed = BASE_FETCH_FAILED if exists else BASE_CLONE_FAILED
        return _git_failed(ctx, _reason(error, failed, BASE_CLONE_TIMED_OUT), error)
    return None


def _open_worktree(
    ctx: StepContext, env: RunEnvironment, *, branch: str, base: str
) -> _Opened | StepResult:
    """Reuse, refuse or create — answering `created_branch`, or the refusal itself."""
    git = ctx.ports.git
    base_dir = env.base_dir(ctx.ports.work_dir)
    worktree = env.worktree_dir(ctx.ports.work_dir, branch)
    try:
        if require_workspace(ctx, str(worktree)).exists(ROOT):
            # Submodule state is not this worktree's own dirt (AD-14, H7 defect fix
            # 2026-09-24): `git.submodule` puts each member on the initiative branch and the
            # hub Run never commits the gitlink move, so the divergence is permanent and
            # intended. Counting it refused every second Run on the worktree, and every
            # retry after a park.
            status = git.status(worktree, ignore_submodules=True)
            reason = REUSED
            if status.strip():
                kept = _keep_leftover(ctx, env, worktree, status)
                if isinstance(kept, StepResult):
                    return kept
                reason = f"{REUSED} · {LEFTOVER_COMMITTED.format(n=kept)}"
            log.info(reason, path=ctx.row.path, worktree=str(worktree))
            recorded = env.worktree_at(str(worktree))
            created = recorded.created_branch if recorded is not None else False
            return _Opened(created_branch=created, reason=reason)
        if git.branch_exists(base_dir, branch):
            git.worktree_add(base_dir, worktree, branch, None)
            return _Opened(created_branch=False, reason=None)
        git.worktree_add(base_dir, worktree, branch, f"origin/{base}")
        return _Opened(created_branch=True, reason=None)
    except GitError as error:
        return _git_failed(
            ctx, _reason(error, WORKTREE_OPEN_FAILED, WORKTREE_OPEN_TIMED_OUT), error
        )


def _keep_leftover(
    ctx: StepContext, env: RunEnvironment, worktree: Path, status: str
) -> int | StepResult:
    """Commit an ended Run's leftover at the root, answering how many paths it held, or the
    `DIRTY` park when AD-14 still refuses it (merge open, rebase open or HEAD detached,
    existing test changed, protected anchor, commit failed — see the module docstring).

    `Git.stage` at the root leaves gitlinks out, so nothing inside a submodule is committed."""
    git = ctx.ports.git
    lines = [line for line in status.splitlines() if line.strip()]
    entries = [porcelain.entry(line) for line in lines]
    changed = tuple(path for _code, paths in entries for path in paths)
    try:
        if unmerged_paths(status) or git.merge_in_progress(worktree):
            return _dirty(ctx, worktree, None)
        blocker = git.commit_blocker(worktree)
        if blocker is not None:
            return _dirty(ctx, worktree, None, BLOCKED[blocker])
        test = _changed_test(entries, env.test_globs)
        if test is not None:
            return _dirty(ctx, worktree, None, CHANGED_TEST.format(path=test))
        rule = ctx.ports.protected_paths
        if rule is not None and rule.check(
            changed=tuple(porcelain.StagedPath(path) for path in changed),
            accepted=env.accepted_under(ctx.row.frame),
        ):
            return _dirty(ctx, worktree, None)
        git.stage(worktree)
        sha = git.commit(worktree, LEFTOVER_MESSAGE)
    except GitError as error:
        return _dirty(ctx, worktree, error.output)
    records.note_commits(ctx, ((ROOT_PATH, sha),), "wip")
    return len(lines)


def _changed_test(entries: list[tuple[str, tuple[str, ...]]], globs: tuple[str, ...]) -> str | None:
    """The first leftover path that is an existing test `test_globs` matches: a tracked file
    modified, deleted, or renamed with either end matching. A new file — untracked, added to
    the index, or the far end of a copy — is free, as hard rule 1 has it."""
    for code, paths in entries:
        if porcelain.RENAMED in code:
            ends = paths
        elif code == UNTRACKED or ADDED in code or porcelain.COPIED in code:
            continue
        else:
            ends = paths[:1]
        for path in ends:
            if is_test(path, globs):
                return path
    return None


def _dirty(
    ctx: StepContext, worktree: Path, output: str | None, cause: str | None = None
) -> StepResult:
    reason = DIRTY.format(path=worktree)
    if cause is not None:
        reason = f"{reason} · {cause}"
    return StepResult(
        status="error",
        gate=ctx.row.gate,
        output_ref=output,
        reason=reason,
        park=Park(kind="misconfigured", reason=reason, path=ctx.row.path),
    )


def _catch_up(ctx: StepContext, worktree: Path, branch: str) -> _CatchUp:
    """Fast-forward an attached branch to its origin head (AD-7).

    A branch that cannot be fast-forwarded — diverged, or the fetch failed — is left exactly
    as it is and the row still ends `done`, saying so; git's own output goes to `output_ref`.
    The row does not park: a build Run's per-story `git.merge` row absorbs a diverged branch,
    and `git.push` parks on one that is still diverged when it gets there."""
    try:
        output = ctx.ports.git.sync(worktree, branch)
    except GitError as error:
        log.warning(LEFT_AS_IS.format(branch=branch), path=ctx.row.path, worktree=str(worktree))
        return _CatchUp(output=error.output, left_as_is=True, timeout_seconds=error.timeout_seconds)
    return _CatchUp(output=output or None, left_as_is=False)


def _run_updates(
    env: RunEnvironment, worktree: Path, branch: str, *, created_branch: bool
) -> RunUpdates:
    """`run.worktree_path`, and the entry appended to `run.worktrees[]` if absent (AD-14)."""
    path = str(worktree)
    entries = env.worktrees
    if env.worktree_at(path) is None:
        entries = (
            *entries,
            Worktree(branch=branch, path=path, created_branch=created_branch, pushed=False),
        )
    return RunUpdates(worktree_path=path, worktrees=entries)


def _reason(error: GitError, failed: str, timed_out: str) -> str:
    if error.timeout_seconds is not None:
        return timed_out.format(seconds=error.timeout_seconds)
    return failed


def _git_failed(ctx: StepContext, reason: str, error: GitError) -> StepResult:
    """A base clone/fetch or a worktree open that failed for a git reason — the same shape
    `git.submodule`, `git.push`, `git.sync` and `git.commit` park with."""
    return StepResult(
        status="error",
        gate=ctx.row.gate,
        output_ref=error.output,
        reason=reason,
        park=Park(kind="misconfigured", reason=reason, path=ctx.row.path),
    )


register(KIND, GitWorktreeExecutor())
