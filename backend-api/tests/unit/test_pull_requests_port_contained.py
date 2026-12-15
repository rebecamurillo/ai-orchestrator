"""`PullRequests.contained` on the port and its shared fake — issue 56."""

from __future__ import annotations

from orchestrator.domain.ports.pull_requests import PullRequests
from tests.unit.fakes.pull_requests import FakePullRequests


def test_the_fake_still_satisfies_the_port() -> None:
    assert isinstance(FakePullRequests(), PullRequests)


def test_the_fake_answers_true_false_and_none_for_contained_and_records_calls() -> None:
    fake = FakePullRequests(
        contained={("o", "a", "main", "f"): True},
        contained_unreadable=[("o", "u", "main", "f")],
    )

    assert fake.contained("o", "a", "main", "f") is True
    assert fake.contained("o", "b", "main", "f") is False
    assert fake.contained("o", "u", "main", "f") is None
    assert fake.contained_calls == [
        ("o", "a", "main", "f"),
        ("o", "b", "main", "f"),
        ("o", "u", "main", "f"),
    ]
