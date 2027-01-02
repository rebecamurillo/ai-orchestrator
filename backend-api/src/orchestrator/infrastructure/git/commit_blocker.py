"""`CommitBlockers` for the subprocess adapter: a mixin over `SubprocessGit`'s `_run`/`_attempt`.

A rebase is found by its state folder, asked for with `rev-parse --git-path` rather than
looked for under `{worktree}/.git/`: every tree a Run works in is a *linked* worktree, whose
`.git` is a file and whose rebase state lives in the base clone's `worktrees/{name}/` — the
same reason `merge_in_progress` asks git about `MERGE_HEAD` instead of the filesystem.
"""

from __future__ import annotations

from pathlib import Path
from typing import Protocol

from orchestrator.domain.ports.git_commit_blocker import (
    DETACHED_HEAD,
    REBASE_IN_PROGRESS,
    CommitBlocker,
)

#: The two folders a stopped rebase leaves in the worktree's git dir: the merge backend's
#: and the apply backend's.
REBASE_FOLDERS = ("rebase-merge", "rebase-apply")


class _Runner(Protocol):
    def _run(self, *arguments: str) -> str: ...

    def _attempt(self, *arguments: str) -> str | None: ...


class CommitBlockerMixin:
    def commit_blocker(self: _Runner, worktree: Path) -> CommitBlocker | None:
        for folder in REBASE_FOLDERS:
            answer = self._run("-C", str(worktree), "rev-parse", "--git-path", folder).strip()
            # relative to the directory the command ran in, when git answers a relative path
            if (worktree / answer).exists():
                return REBASE_IN_PROGRESS
        # `symbolic-ref --quiet HEAD` exits 1, with no output, on a detached HEAD
        if self._attempt("-C", str(worktree), "symbolic-ref", "--quiet", "HEAD") is None:
            return DETACHED_HEAD
        return None
