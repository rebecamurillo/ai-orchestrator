"""`GitHubPullRequests.contained` — issue 111 items 2 and 4: the compare request itself.

Decision 2027-01-01 (issue 111): `base` and `head` are quoted with `quote(name, safe="/")`
before they go into the compare URL, and the request sends `per_page=1`.
"""

from __future__ import annotations

import httpx
import pytest

from orchestrator.infrastructure.github.pull_requests import GitHubPullRequests

TOKEN = "tok-test-value"


def compare_request(base: str, head: str) -> httpx.Request:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"status": "ahead"})

    GitHubPullRequests(TOKEN, transport=httpx.MockTransport(handler)).contained(
        "o", "a", base, head
    )
    (request,) = seen
    return request


@pytest.mark.parametrize(
    ("base", "head", "raw_path"),
    [
        ("main", "feat/a#b", b"/repos/o/a/compare/main...feat/a%23b"),
        ("feat/50%", "main", b"/repos/o/a/compare/feat/50%25...main"),
    ],
)
def test_base_and_head_are_quoted_into_the_compare_path(
    base: str, head: str, raw_path: bytes
) -> None:
    request = compare_request(base, head)

    assert request.url.raw_path.split(b"?", 1)[0] == raw_path


def test_the_compare_request_asks_for_one_commit_per_page() -> None:
    request = compare_request("main", "feat/example")

    assert request.url.params.get("per_page") == "1"
