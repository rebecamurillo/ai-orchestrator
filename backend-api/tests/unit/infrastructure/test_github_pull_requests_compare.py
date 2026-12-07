"""`GitHubPullRequests.contained` — issue 56: a branch landed without a pull request."""

from __future__ import annotations

import httpx
import pytest
from structlog.testing import capture_logs

from orchestrator.infrastructure.github.pull_requests import GitHubPullRequests

TOKEN = "tok-test-value"


def adapter(transport: httpx.MockTransport) -> GitHubPullRequests:
    return GitHubPullRequests(TOKEN, transport=transport)


def answering(status: int, content: str | bytes) -> httpx.MockTransport:
    return httpx.MockTransport(lambda request: httpx.Response(status, content=content))


@pytest.mark.parametrize(
    ("compare_status", "expected"),
    [("identical", True), ("behind", True), ("ahead", False), ("diverged", False)],
)
def test_the_compare_status_says_whether_the_head_is_in_the_base(
    compare_status: str, expected: bool
) -> None:
    body = f'{{"status": "{compare_status}"}}'

    assert adapter(answering(200, body)).contained("o", "a", "main", "feat/example") is expected


def test_the_request_is_the_compare_of_base_and_head_with_the_token() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json={"status": "identical"})

    adapter(httpx.MockTransport(handler)).contained("o", "a", "main", "feat/example")

    (request,) = seen
    assert request.method == "GET"
    assert request.url.host == "api.github.com"
    assert request.url.path == "/repos/o/a/compare/main...feat/example"
    assert request.headers["Authorization"] == f"Bearer {TOKEN}"
    assert request.headers["Accept"] == "application/vnd.github+json"


def _timeout(request: httpx.Request) -> httpx.Response:
    raise httpx.ReadTimeout("slow", request=request)


@pytest.mark.parametrize(
    "transport",
    [
        answering(404, '{"message": "Not Found"}'),
        answering(401, "{}"),
        answering(403, "{}"),
        answering(429, "{}"),
        answering(500, "{}"),
        answering(200, "not json"),
        answering(200, "[]"),
        answering(200, "{}"),
        answering(200, '{"status": 3}'),
        answering(200, '{"status": "unheard-of"}'),
        httpx.MockTransport(_timeout),
    ],
)
def test_anything_unreadable_is_none_and_logged_without_the_token(
    transport: httpx.MockTransport,
) -> None:
    with capture_logs() as logs:
        assert adapter(transport).contained("o", "a", "main", "feat/example") is None

    (event,) = [e for e in logs if e["event"] == "branch_compare_unreadable"]
    assert (event["owner"], event["repo"], event["base"], event["head"]) == (
        "o",
        "a",
        "main",
        "feat/example",
    )
    assert "status" in event
    assert TOKEN not in repr(logs)
