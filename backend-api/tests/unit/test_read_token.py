"""The optional read-only bearer Garden reads an instance with (initiative
orchestrator-garden-dashboard, story 1.1, 2026-12-21; AD-4, AD-5, owner decision R1).

`ORCHESTRATOR_READ_TOKEN` answers 200 on the operations `READ_TOKEN_OPERATIONS` lists and a
403 problem document everywhere else under `/api/v1`; at `/mcp` it is a wrong token. Blank,
it changes nothing on the wire. Equal to the login, it refuses start-up without printing
either value.
"""

from __future__ import annotations

import json
from typing import Any

import httpx
import pytest
from check_env_contract import check_deploy, env_example_variables
from fastapi import FastAPI
from pydantic import ValidationError

from orchestrator.api.mcp_mount import MCP_PATH
from orchestrator.api.providers_overview import overview_ports
from orchestrator.api.read_token import READ_TOKEN_OPERATIONS
from orchestrator.application.use_cases.overview import OverviewPorts
from orchestrator.infrastructure.settings import Settings
from orchestrator.main import create_app
from tests.unit.conftest import REPO_ROOT, parse_env_example
from tests.unit.test_overview_use_case import World

HTTP_OK = 200
HTTP_UNAUTHORIZED = 401
HTTP_FORBIDDEN = 403
API_PREFIX = "/api/v1"
PROBLEM_MEDIA = "application/problem+json"
READ_TOKEN = "a-read-only-placeholder-for-garden"
LOGIN = "a-login-placeholder-value"
CODE = "refusal-read-only-token"
CONTRACT = REPO_ROOT / "contracts" / "openapi.json"
DEPLOY_ENV_EXAMPLE = REPO_ROOT / "deploy" / ".env.example"
PROTOCOL_HEADERS = {
    "Content-Type": "application/json",
    "Accept": "application/json, text/event-stream",
}


def _bearer(token: str) -> dict[str, str]:
    return {"Authorization": f"Bearer {token}"}


def _client(app: FastAPI) -> httpx.AsyncClient:
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    return httpx.AsyncClient(transport=transport, base_url="http://backend-api")


def _versioned_operations(document: dict[str, Any]) -> list[tuple[str, str]]:
    return [
        (method, path)
        for path, operations in document.get("paths", {}).items()
        if path.startswith(API_PREFIX)
        for method in operations
        if method in ("get", "post", "put", "patch", "delete")
    ]


def _concrete(path: str) -> str:
    parts = [
        "01a06887-79ab-759b-97a0-71c32ad939c2" if part.startswith("{") else part
        for part in path.split("/")
    ]
    return "/".join(parts)


@pytest.fixture
def read_env(env: dict[str, str], monkeypatch: pytest.MonkeyPatch) -> dict[str, str]:
    monkeypatch.setenv("ORCHESTRATOR_READ_TOKEN", READ_TOKEN)
    return {**env, "ORCHESTRATOR_READ_TOKEN": READ_TOKEN}


def _real_app() -> FastAPI:
    """The real app, its overview reading empty shared fakes instead of the database."""
    app = create_app(Settings())
    world = World()

    def ports() -> OverviewPorts:
        return world.ports

    app.dependency_overrides[overview_ports] = ports
    return app


async def _assert_refused_outside_the_allow_list(client: httpx.AsyncClient) -> None:
    document = (await client.get("/openapi.json")).json()
    operations = [
        (method, path)
        for method, path in _versioned_operations(document)
        if document["paths"][path][method]["operationId"] not in READ_TOKEN_OPERATIONS
    ]
    assert operations
    for method, path in operations:
        response = await client.request(method, _concrete(path), headers=_bearer(READ_TOKEN))

        where = f"{method} {path}"
        assert response.status_code == HTTP_FORBIDDEN, where
        assert response.headers["content-type"].startswith(PROBLEM_MEDIA), where
        body = response.json()
        assert body["title"] == "forbidden", where
        assert body["code"] == CODE, where
        assert body["guide"] == f"errors/{CODE}", where
        assert READ_TOKEN not in response.text, where


# ── the allow-list ───────────────────────────────────────────────────────────


def test_allow_list_is_exactly_the_overview() -> None:
    assert frozenset({"read_overview_api_v1_overview_get"}) == READ_TOKEN_OPERATIONS
    assert "ping_api_v1_ping_get" not in READ_TOKEN_OPERATIONS


async def test_read_token_passes_on_the_allow_listed_operation(read_env: dict[str, str]) -> None:
    # orchestrator-garden-dashboard 1.2, 2026-12-21: the fixture route gives way to the real one.
    app = _real_app()

    async with _client(app) as client:
        response = await client.get(f"{API_PREFIX}/overview", headers=_bearer(READ_TOKEN))
        full = await client.get(
            f"{API_PREFIX}/overview", headers=_bearer(read_env["ORCHESTRATOR_TOKEN"])
        )

    assert response.status_code == HTTP_OK, response.text
    assert response.json()["overview_contract"] == 1
    assert full.status_code == HTTP_OK
    assert full.json()["overview_contract"] == 1


async def test_read_token_is_refused_everywhere_else(read_env: dict[str, str]) -> None:
    # orchestrator-garden-dashboard 1.2, 2026-12-21: every operation outside the allow-list.
    app = create_app(Settings())

    async with _client(app) as client:
        await _assert_refused_outside_the_allow_list(client)


async def test_read_token_reads_the_real_overview(read_env: dict[str, str]) -> None:
    app = _real_app()

    async with _client(app) as client:
        response = await client.get(f"{API_PREFIX}/overview", headers=_bearer(READ_TOKEN))
        assert response.status_code == HTTP_OK, response.text
        assert response.json()["instance"] == {"name": None}
        await _assert_refused_outside_the_allow_list(client)


# ── a blank read token ───────────────────────────────────────────────────────


async def test_blank_read_token_accepts_nothing(
    env: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ORCHESTRATOR_READ_TOKEN", "")
    app = create_app(Settings())

    async with _client(app) as client:
        missing = await client.get(f"{API_PREFIX}/ping")
        empty = await client.get(f"{API_PREFIX}/ping", headers={"Authorization": "Bearer "})
        anything = await client.get(f"{API_PREFIX}/ping", headers=_bearer("any-string"))

    for response in (missing, empty, anything):
        assert response.status_code == HTTP_UNAUTHORIZED
        assert response.content == missing.content


# ── start-up ─────────────────────────────────────────────────────────────────


def test_read_token_equal_to_the_login_refuses_start_up(
    env: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("ORCHESTRATOR_TOKEN", LOGIN)
    monkeypatch.setenv("ORCHESTRATOR_READ_TOKEN", LOGIN)

    with pytest.raises(ValidationError) as caught:
        Settings()

    text = str(caught.value)
    assert "ORCHESTRATOR_READ_TOKEN" in text
    assert "ORCHESTRATOR_TOKEN" in text
    assert LOGIN not in text
    for name, value in env.items():
        if "TOKEN" in name or "SECRET" in name or "KEY" in name:
            assert not value or value not in text, name


# ── /mcp ─────────────────────────────────────────────────────────────────────


async def test_mcp_refuses_the_read_token(read_env: dict[str, str]) -> None:
    app = create_app(Settings())
    call = {"jsonrpc": "2.0", "id": 1, "method": "ping"}

    async with _client(app) as client:
        read = await client.post(
            MCP_PATH, json=call, headers={**PROTOCOL_HEADERS, **_bearer(READ_TOKEN)}
        )
        wrong = await client.post(
            MCP_PATH, json=call, headers={**PROTOCOL_HEADERS, **_bearer("not-the-token")}
        )

    assert read.status_code == HTTP_UNAUTHORIZED
    assert read.content == wrong.content
    assert read.headers.get("www-authenticate") == wrong.headers.get("www-authenticate")


# ── the published contract and the deploy copy ──────────────────────────────


def test_contract_declares_the_403() -> None:
    document = json.loads(CONTRACT.read_text())
    operations = _versioned_operations(document)
    assert operations

    for method, path in operations:
        responses = document["paths"][path][method]["responses"]
        assert "403" in responses, f"{method} {path}"
        content = responses["403"]["content"]
        assert PROBLEM_MEDIA in content, f"{method} {path}"
        assert content[PROBLEM_MEDIA]["schema"]["$ref"].endswith("/ProblemDetail"), path


def test_deploy_env_example_lists_the_read_token() -> None:
    assert parse_env_example(DEPLOY_ENV_EXAMPLE)["ORCHESTRATOR_READ_TOKEN"] == ""
    assert parse_env_example(REPO_ROOT / ".env.example")["ORCHESTRATOR_READ_TOKEN"] == ""

    assert check_deploy(env_example_variables(), DEPLOY_ENV_EXAMPLE, ".env.example") == 0
