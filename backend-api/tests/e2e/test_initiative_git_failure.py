"""Initiative create and reopen against a hub whose remote git cannot read answer a described
502 and write nothing (issue 37), through the real `Git` adapter on the running stack.

The hub is `test_initiatives.Hub`'s; its bare origin is moved away for the call and put back in
`finally`, so the package, the project and the cleanup see a healthy remote again.
"""

from __future__ import annotations

from collections.abc import Iterator

import httpx
import pytest

from orchestrator.infrastructure.settings import Settings
from tests.e2e.test_initiatives import (
    INITIATIVES,
    SIGNAL_TIMEOUT_SECONDS,
    TIMEOUT_SECONDS,
    Hub,
    detail_of,
    in_stack,
    parked_on,
    spec_run_id,
)

HTTP_BAD_GATEWAY = 502
MOVE = 'mv "$1" "$2"'
FILE_SCHEME = "file://"
AWAY = ".away"


@pytest.fixture(scope="module")
def settings(stack: str) -> Settings:
    return Settings()


@pytest.fixture(scope="module")
def api(stack: str, bearer: dict[str, str]) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=TIMEOUT_SECONDS) as client:
        yield client


@pytest.fixture
def hub(api: httpx.Client, settings: Settings) -> Iterator[Hub]:
    made = Hub(api, settings)
    yield made
    made.cleanup()


def check_refusal(response: httpx.Response, url: str) -> None:
    assert response.status_code == HTTP_BAD_GATEWAY, response.text
    assert response.headers["content-type"].startswith("application/problem+json")
    body = response.json()
    assert body["code"] == "refusal-git-remote-failed"
    assert body["guide"] == "errors/refusal-git-remote-failed"
    assert url in body["detail"]
    assert "check the repository URL" in body["detail"]


def test_a_create_against_an_unreadable_remote_is_a_502_and_creates_nothing(
    api: httpx.Client, hub: Hub
) -> None:
    origin = hub.url.removeprefix(FILE_SCHEME)
    in_stack(MOVE, origin, origin + AWAY)
    try:
        response = hub.create("Unreadable remote")
    finally:
        in_stack(MOVE, origin + AWAY, origin)

    check_refusal(response, hub.url)
    listed = api.get(INITIATIVES, params={"project_id": hub.project_id, "filter": "all"})
    assert listed.json()["items"] == []


def test_a_reopen_against_an_unreadable_remote_is_a_502_and_leaves_the_run_live(
    api: httpx.Client, hub: Hub
) -> None:
    created = hub.new()
    parked_on(api, spec_run_id(created), "intake")
    origin = hub.url.removeprefix(FILE_SCHEME)
    in_stack(MOVE, origin, origin + AWAY)
    try:
        response = api.post(
            f"{INITIATIVES}/{created['id']}/reopen",
            json={"step": "intake", "reason": "again"},
            timeout=SIGNAL_TIMEOUT_SECONDS,
        )
    finally:
        in_stack(MOVE, origin + AWAY, origin)

    check_refusal(response, hub.url)
    detail = detail_of(api, str(created["id"]))
    assert [run["status"] for run in detail["runs"]] == ["needs_you"]
    assert detail["round"] == 1
