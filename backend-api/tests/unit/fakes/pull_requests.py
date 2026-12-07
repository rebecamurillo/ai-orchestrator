"""In-memory `PullRequests` — the one fake for that port (AD-18). Reuse it; do not write another."""

from __future__ import annotations

from collections.abc import Iterable


class FakePullRequests:
    """Answers from a dict keyed `(owner, repo, head)`; an unknown key is `False`."""

    def __init__(
        self,
        answers: dict[tuple[str, str, str], bool] | None = None,
        unreadable: Iterable[tuple[str, str, str]] = (),
        contained: dict[tuple[str, str, str, str], bool] | None = None,
        contained_unreadable: Iterable[tuple[str, str, str, str]] = (),
    ) -> None:
        self.answers = dict(answers or {})
        self.unreadable = set(unreadable)
        self.calls: list[tuple[str, str, str]] = []
        self.contained_answers = dict(contained or {})
        self.contained_unreadable = set(contained_unreadable)
        self.contained_calls: list[tuple[str, str, str, str]] = []

    def contained(self, owner: str, repo: str, base: str, head: str) -> bool | None:
        key = (owner, repo, base, head)
        self.contained_calls.append(key)
        if key in self.contained_unreadable:
            return None
        return self.contained_answers.get(key, False)

    def merged(self, owner: str, repo: str, head: str) -> bool | None:
        key = (owner, repo, head)
        self.calls.append(key)
        if key in self.unreadable:
            return None
        return self.answers.get(key, False)
