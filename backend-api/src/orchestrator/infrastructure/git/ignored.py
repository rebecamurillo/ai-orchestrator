"""`IgnoredPaths` for the subprocess adapter: a mixin over `SubprocessGit`'s `_run`.

`git check-ignore` consults the index, so a tracked path is never reported, and it exits 1
when no path is ignored — an answer, not a failure. Every other exit is a `GitError`.
"""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Protocol

from orchestrator.domain.ports.git import GitError
from orchestrator.infrastructure.git.worktrees import END_OF_OPTIONS, RAW_PATHS

#: `check-ignore`'s exit code for "none of these paths is ignored".
NONE_IGNORED = 1


class _Runner(Protocol):
    def _run(self, *arguments: str) -> str: ...


class IgnoredPathsMixin:
    def ignored(self: _Runner, worktree: Path, paths: Sequence[str]) -> frozenset[str]:
        if not paths:
            return frozenset()
        try:
            answer = self._run(
                "-C", str(worktree), *RAW_PATHS, "check-ignore", END_OF_OPTIONS, *paths
            )
        except GitError as error:
            if error.exit_code == NONE_IGNORED:
                return frozenset()
            raise
        return frozenset(line for line in answer.splitlines() if line)
