"""`IgnoredPaths`: the one question about git's ignore rules this system asks.

Part of the `Git` port, in a module of its own for the 400-line cap. The prepare phase asks
it before staging its own writes (AD-9): a path git ignores and does not track cannot be
staged without `--force`, and needs no staging either, because nothing that reads a range of
commits for AD-17 — `diff_names` lists untracked files with `--exclude-standard` — can see it.
"""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path
from typing import Protocol, runtime_checkable


@runtime_checkable
class IgnoredPaths(Protocol):
    def ignored(self, worktree: Path, paths: Sequence[str]) -> frozenset[str]:
        """The members of `paths` git ignores in `worktree` and does not track.

        A path need not exist: ignore rules are patterns, which is what lets the caller ask
        about a file it has just moved away. A tracked path is never ignored, whatever the
        rules say. No paths, or none ignored, is `frozenset()`; a failure is a `GitError`.
        """
        ...
