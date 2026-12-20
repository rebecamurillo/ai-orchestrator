"""`api/query_guard.py`: a GET under `/api/v1` refuses a query parameter it does not declare.

Issue #72: `GET /runs?label=…` answered every Run, the client trusted the filter and
cancelled other projects' Runs. An unsupported or mistyped filter must never widen a result
set, so it is a 422 problem document naming the parameter and the ones the route accepts.
"""

from __future__ import annotations

from typing import Annotated

import httpx
import pytest
from fastapi import APIRouter, Depends, FastAPI, Request

from orchestrator.api.errors import PROBLEM_MEDIA_TYPE
from orchestrator.api.protected_routes import mount_protected
from orchestrator.api.providers import run_read_ports
from orchestrator.api.query_guard import UNKNOWN_REASON, refuse_unknown_query
from orchestrator.application.use_cases.create_run import RunReadPorts
from orchestrator.infrastructure.settings import Settings
from orchestrator.main import create_app
from tests.unit.fakes.projects import FakeProjectRepository, FakeRepositoryRepository
from tests.unit.fakes.runs import FakeGateRecordRepository, FakeRunRepository, FakeStepRunRepository

HTTP_OK = 200
HTTP_UNAUTHORIZED = 401
HTTP_UNPROCESSABLE = 422
RUNS = "/api/v1/runs"


def _mode(opened: bool = False) -> bool:
    return opened


def _scratch_router() -> APIRouter:
    scratch = APIRouter()

    @scratch.get("/scratch-list")
    def scratch_list(
        mode: Annotated[bool, Depends(_mode)], status: str | None = None
    ) -> dict[str, object]:
        return {"opened": mode, "status": status}

    @scratch.post("/scratch-list")
    def scratch_post() -> dict[str, bool]:
        return {"ok": True}

    return scratch


@pytest.fixture
def app(env: dict[str, str]) -> FastAPI:
    app = create_app(Settings())
    ports = RunReadPorts(
        runs=FakeRunRepository([]),
        steps=FakeStepRunRepository(),
        projects=FakeProjectRepository([]),
        repositories=FakeRepositoryRepository([]),
        gate_records=FakeGateRecordRepository(),
    )
    app.dependency_overrides[run_read_ports] = lambda: ports
    mount_protected(app, _scratch_router())
    return app


def _client(app: FastAPI, token: str | None) -> httpx.AsyncClient:
    headers = {"Authorization": f"Bearer {token}"} if token else {}
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, raise_app_exceptions=False),
        base_url="http://backend-api",
        headers=headers,
    )


async def test_an_unknown_filter_on_the_run_list_is_a_422_naming_it_and_the_accepted_ones(
    app: FastAPI, env: dict[str, str]
) -> None:
    async with _client(app, env["ORCHESTRATOR_TOKEN"]) as client:
        response = await client.get(f"{RUNS}?label=fabrique-sitting")

    assert response.status_code == HTTP_UNPROCESSABLE
    assert response.headers["content-type"].startswith(PROBLEM_MEDIA_TYPE)
    body = response.json()
    assert body["title"] == UNKNOWN_REASON == "unknown query parameter"
    assert "`label`" in body["detail"]
    assert "`view`" in body["detail"]
    assert "`project_id`" in body["detail"]
    assert body["errors"] == [{"path": "query.label", "reason": UNKNOWN_REASON}]
    assert body["instance"] == RUNS


async def test_an_empty_unknown_parameter_is_refused_too_and_every_unknown_one_is_named(
    app: FastAPI, env: dict[str, str]
) -> None:
    async with _client(app, env["ORCHESTRATOR_TOKEN"]) as client:
        response = await client.get(f"{RUNS}?limit=&label=x&view=board")

    assert response.status_code == HTTP_UNPROCESSABLE
    paths = [error["path"] for error in response.json()["errors"]]
    assert paths == ["query.label", "query.limit"]


async def test_the_declared_parameters_still_answer(app: FastAPI, env: dict[str, str]) -> None:
    async with _client(app, env["ORCHESTRATOR_TOKEN"]) as client:
        plain = await client.get(RUNS)
        board = await client.get(f"{RUNS}?view=board")

    assert plain.status_code == HTTP_OK
    assert board.status_code == HTTP_OK


async def test_a_parameter_a_dependency_declares_is_accepted(
    app: FastAPI, env: dict[str, str]
) -> None:
    async with _client(app, env["ORCHESTRATOR_TOKEN"]) as client:
        response = await client.get("/api/v1/scratch-list?opened=true&status=done")

    assert response.status_code == HTTP_OK
    assert response.json() == {"opened": True, "status": "done"}


async def test_a_route_without_query_parameters_says_it_accepts_none(
    app: FastAPI, env: dict[str, str]
) -> None:
    async with _client(app, env["ORCHESTRATOR_TOKEN"]) as client:
        response = await client.get("/api/v1/projects?limit=5")

    assert response.status_code == HTTP_UNPROCESSABLE
    assert "accepts no query parameters" in response.json()["detail"]


async def test_routers_mounted_beside_the_helper_are_guarded_too(
    app: FastAPI, env: dict[str, str]
) -> None:
    """`graph_text.router` and `templates.router` are mounted by hand in `main.py`."""
    async with _client(app, env["ORCHESTRATOR_TOKEN"]) as client:
        templates = await client.get("/api/v1/templates?label=x")
        graph = await client.get("/api/v1/templates/some-name/graph?label=x")

    assert templates.status_code == HTTP_UNPROCESSABLE
    assert graph.status_code == HTTP_UNPROCESSABLE


async def test_the_bearer_is_checked_before_the_query(app: FastAPI) -> None:
    async with _client(app, None) as client:
        response = await client.get(f"{RUNS}?label=x")

    assert response.status_code == HTTP_UNAUTHORIZED


def test_a_request_no_route_matched_is_left_alone() -> None:
    request = Request({"type": "http", "method": "GET", "query_string": b"label=x", "headers": []})

    assert refuse_unknown_query(request) is None


async def test_only_reads_are_guarded(app: FastAPI, env: dict[str, str]) -> None:
    async with _client(app, env["ORCHESTRATOR_TOKEN"]) as client:
        response = await client.post("/api/v1/scratch-list?label=x")

    assert response.status_code == HTTP_OK
