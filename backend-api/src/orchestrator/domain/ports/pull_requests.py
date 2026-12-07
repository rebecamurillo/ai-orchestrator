"""The port for asking GitHub whether a branch's pull request was merged."""

from __future__ import annotations

from typing import Protocol, runtime_checkable


@runtime_checkable
class PullRequests(Protocol):
    def merged(self, owner: str, repo: str, head: str) -> bool | None:
        """`True` when a pull request from `head` was merged in `owner/repo`, `False` when
        none was, `None` when GitHub could not be read."""
        ...

    def contained(self, owner: str, repo: str, base: str, head: str) -> bool | None:
        """`True` when `head` is already part of `base` (a branch landed without a pull request),
        `False` when it carries commits `base` lacks, `None` when GitHub could not be read or
        the branch is gone."""
        ...
