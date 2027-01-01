"""`CommitBlockers`: whether a commit in this worktree would leave its branch behind.

Part of the `Git` port, in a module of its own for the 400-line cap. `git.worktree` asks it
before it keeps an ended Run's leftover in a `wip:` commit (AD-14, issue #142). On a detached
HEAD — which a stopped rebase also leaves — `add -A` + `commit` succeeds and the branch does
not move, while `git.push` pushes the branch by name: the commit, and everything a Run does
after it, would never reach the origin. A merge in progress is `merge_in_progress`'s
question; a cherry-pick or a revert in progress is not a blocker, since the commit completes
it on the branch.
"""

from __future__ import annotations

from pathlib import Path
from typing import Final, Literal, Protocol, runtime_checkable

#: A rebase is stopped in the worktree (`rebase-merge` or `rebase-apply` in its git dir).
REBASE_IN_PROGRESS: Final = "rebase"
#: `HEAD` names no branch.
DETACHED_HEAD: Final = "detached"

CommitBlocker = Literal["rebase", "detached"]


@runtime_checkable
class CommitBlockers(Protocol):
    def commit_blocker(self, worktree: Path) -> CommitBlocker | None:
        """`REBASE_IN_PROGRESS` first, then `DETACHED_HEAD`, or `None` when a commit here
        moves the checked-out branch. A failure is a `GitError`."""
        ...
