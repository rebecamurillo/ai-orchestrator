"""Which paths of a `git status --porcelain` are still unmerged. Pure."""

from __future__ import annotations

from orchestrator.application.rules import porcelain

#: The two-letter porcelain codes git reports for a path a merge left unresolved.
UNMERGED_CODES: frozenset[str] = frozenset({"DD", "AU", "UD", "UA", "DU", "AA", "UU"})


def unmerged_paths(status: str) -> tuple[str, ...]:
    """The paths whose code is unmerged, in order; untracked and staged files are not."""
    return tuple(
        porcelain.entry(line)[1][0] for line in status.splitlines() if line[:2] in UNMERGED_CODES
    )
