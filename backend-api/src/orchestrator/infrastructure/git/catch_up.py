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

#: Where a base clone's origin refs live; the same word `worktrees.py` uses.
ORIGIN = "origin"
#: Ends git's option parsing before a branch name.
END_OF_OPTIONS = "--"
#: A target repository's hooks never run under the orchestrator (see `worktrees.py`).
NO_HOOKS = ("-c", "core.hooksPath=/dev/null")

#: `SubprocessGit._run` and `_attempt`, as this function sees them.
Run = Callable[..., str]
Attempt = Callable[..., "str | None"]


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
    held = attempt("-C", tree, "ls-remote", "--heads", ORIGIN, END_OF_OPTIONS, branch)
    if not (held or "").strip():
        return None
    fetched = run("-C", tree, "fetch", ORIGIN, END_OF_OPTIONS, branch)
    remote = f"{ORIGIN}/{branch}"
    behind = attempt("-C", tree, "merge-base", "--is-ancestor", "HEAD", remote)
    if behind is None:
        return None
    if attempt("-C", tree, "merge-base", "--is-ancestor", remote, "HEAD") is not None:
        return None
    return fetched + run("-C", tree, *NO_HOOKS, "merge", "--ff-only", remote)
