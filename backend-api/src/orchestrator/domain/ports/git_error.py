"""`GitError`: a git command that failed, and the facts the adapter found about why.

Its own module because `git.py` is at the module size cap; `git.py` re-exports it, so every
importer keeps `from orchestrator.domain.ports.git import GitError`.
"""

from __future__ import annotations


class GitError(Exception):
    """A git command that failed, as the rules above are allowed to see it.

    `output` is already redacted by the adapter (AD-5): a credential that appeared in git's
    own message is `***` by the time it reaches this object, so a caller storing it verbatim
    — which is exactly what the clone check does — cannot leak one.

    The application layer cannot run git (AD-2), so the adapter states what only it can
    know (#135): `timeout_seconds` when git outlived its limit (#108), `diverged` when a
    fast-forward was refused because `HEAD` is not an ancestor of the fetched head, and
    `unmerged_paths` when a merge left conflicted files in the index.
    """

    timeout_seconds: int | None = None
    diverged: bool = False
    unmerged_paths: tuple[str, ...] = ()

    def __init__(self, *, command: str, exit_code: int, output: str) -> None:
        super().__init__(f"{command} exited {exit_code}: {output}")
        self.command = command
        self.exit_code = exit_code
        self.output = output
