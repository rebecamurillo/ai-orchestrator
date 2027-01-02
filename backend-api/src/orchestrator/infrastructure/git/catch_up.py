"""Bring a worktree's branch up to its origin head before `Git.merge` builds on it (#53).

A Run attached to a shared branch holds the commit it attached to. When the origin moved
meanwhile, a merge made on the stale branch is a commit the origin does not descend from:
the push is rejected, and `sync` — fetch, then `merge --ff-only` — can never fast-forward a
local merge commit, so every `retry` of the push parks again.

Only the strict case is taken: the branch is fast-forwarded when its `HEAD` is an ancestor
of `origin/{branch}`. A branch with commits of its own (ahead or diverged) is left exactly
as it is — joining two histories is a choice this function does not make for the Operator —
and so is a branch the origin does not hold (one this Run created and never pushed) or a
detached `HEAD`. A failed fetch or fast-forward raises the `GitError` the caller reports.

A function over the adapter's own `_run` / `_attempt` rather than a method: `worktrees.py` is
at the module size cap, and the commands still run through `SubprocessGit`'s credential path.
"""

from __future__ import annotations

from collections.abc import Callable
from pathlib import Path

from orchestrator.domain.ports.git import GitError

#: Where a base clone's origin refs live; the same word `worktrees.py` uses.
ORIGIN = "origin"
#: Ends git's option parsing before a branch name.
END_OF_OPTIONS = "--"
#: A target repository's hooks never run under the orchestrator (see `worktrees.py`).
NO_HOOKS = ("-c", "core.hooksPath=/dev/null")

#: `SubprocessGit._run` and `_attempt`, as this function sees them.
Run = Callable[..., str]
Attempt = Callable[..., "str | None"]

#: What `ls-remote --exit-code` exits with when the remote answered and holds no such ref.
REF_ABSENT_EXIT_CODE = 2


def origin_holds(run: Run, worktree: Path, branch: str) -> bool:
    """Whether the origin has a head named `branch`; a remote that did not answer raises.

    `--exit-code` is what tells the two apart (#135): without it git exits 0 with empty
    output for an absent ref, and a revoked token or a vanished remote read as "absent".
    Here in `catch_up.py` rather than in `worktrees.py` only for that module's size cap.
    """
    ref = f"refs/heads/{branch}"
    try:
        run("-C", str(worktree), "ls-remote", "--exit-code", "--heads", ORIGIN, END_OF_OPTIONS, ref)
    except GitError as error:
        if error.exit_code != REF_ABSENT_EXIT_CODE:
            raise
        return False
    return True


def catch_up(run: Run, attempt: Attempt, worktree: Path) -> str | None:
    """Fast-forward the checked-out branch onto its origin head; its output, or `None`.

    `None` is every case that moves nothing: a detached `HEAD`, a branch the origin does not
    hold, or a branch that is not strictly behind its origin head.
    """
    tree = str(worktree)
    current = attempt("-C", tree, "symbolic-ref", "--quiet", "--short", "HEAD")
    if current is None:
        return None
    branch = current.strip()
    if not origin_holds(run, worktree, branch):
        return None
    fetched = run("-C", tree, "fetch", ORIGIN, END_OF_OPTIONS, branch)
    remote = f"{ORIGIN}/{branch}"
    behind = attempt("-C", tree, "merge-base", "--is-ancestor", "HEAD", remote)
    if behind is None:
        return None
    if attempt("-C", tree, "merge-base", "--is-ancestor", remote, "HEAD") is not None:
        return None
    return fetched + run("-C", tree, *NO_HOOKS, "merge", "--ff-only", remote)


def divergent_branch(attempt: Attempt, worktree: Path) -> str | None:
    """The checked-out branch when it and `origin/{branch}` each hold a commit the other
    lacks; `None` for a detached `HEAD`, no origin ref, or a branch ahead, behind or level.

    Reads the origin ref as last fetched (by `catch_up`) and fetches nothing itself (#126).
    """
    tree = str(worktree)
    current = attempt("-C", tree, "symbolic-ref", "--quiet", "--short", "HEAD")
    if current is None:
        return None
    branch = current.strip()
    remote = f"refs/remotes/{ORIGIN}/{branch}"
    if attempt("-C", tree, "rev-parse", "--verify", "--quiet", remote) is None:
        return None
    if attempt("-C", tree, "merge-base", "--is-ancestor", "HEAD", remote) is not None:
        return None
    if attempt("-C", tree, "merge-base", "--is-ancestor", remote, "HEAD") is not None:
        return None
    return branch
