"""`GET /api/v1/overview` over ASGI on the shared fakes, and the instance name setting
(initiative orchestrator-garden-dashboard, story 1.2, 2026-12-21; owner decisions R2, R10)."""

from __future__ import annotations

import httpx
import pytest
from check_env_contract import check_deploy, env_example_variables
from fastapi import FastAPI

from orchestrator.api.providers_overview import overview_ports
from orchestrator.api.routers import overview as overview_router
from orchestrator.api.schemas.overview import OverviewOut
from orchestrator.application.use_cases.overview import OverviewPorts
from orchestrator.infrastructure.settings import Settings
from orchestrator.main import create_app
from tests.unit.conftest import REPO_ROOT, parse_env_example
from tests.unit.test_overview_use_case import World

HTTP_OK = 200
OVERVIEW = "/api/v1/overview"
DEPLOY_ENV_EXAMPLE = REPO_ROOT / "deploy" / ".env.example"
TOP_KEYS = {"overview_contract", "instance", "read_at", "projects", "initiatives", "runs"}
RUN_KEYS = {"id", "project_id", "initiative_id", "status", "label", "cost_usd", "steps", "park"}
PARK_KEYS = {"step_path", "step_label", "since", "reason"}


def _app(env: dict[str, str], world: World) -> tuple[FastAPI, str]:
    app = create_app(Settings())

    def ports() -> OverviewPorts:
        return world.ports

    app.dependency_overrides[overview_ports] = ports
    return app, env["ORCHESTRATOR_TOKEN"]


async def _get(app: FastAPI, token: str) -> httpx.Response:
    transport = httpx.ASGITransport(app=app, raise_app_exceptions=False)
    async with httpx.AsyncClient(transport=transport, base_url="http://backend-api") as client:
        return await client.get(OVERVIEW, headers={"Authorization": f"Bearer {token}"})


@pytest.mark.parametrize(("value", "shown"), [("studio", "studio"), ("", None)])
async def test_instance_name(
    env: dict[str, str], monkeypatch: pytest.MonkeyPatch, value: str, shown: str | None
) -> None:
    monkeypatch.setenv("ORCHESTRATOR_INSTANCE_NAME", value)
    app, token = _app(env, World())

    response = await _get(app, token)

    assert response.status_code == HTTP_OK, response.text
    body = response.json()
    assert body["instance"] == {"name": shown}
    assert body["overview_contract"] == 1
    assert body["read_at"].endswith("Z")


async def test_dependency_park_has_no_step(env: dict[str, str]) -> None:
    world = World()
    run = world.run(None, status="needs_you", park_kind="dependency", park_path=None)
    app, token = _app(env, world)

    response = await _get(app, token)

    assert response.status_code == HTTP_OK, response.text
    body = response.json()
    OverviewOut.model_validate(body)
    assert set(body) == TOP_KEYS
    (shown,) = body["runs"]
    assert set(shown) == RUN_KEYS
    assert shown["id"] == str(run.id)
    assert set(shown["park"]) == PARK_KEYS
    assert shown["park"]["step_path"] is None
    assert shown["park"]["step_label"] is None
    assert shown["cost_usd"] is None


def test_deploy_env_example_lists_the_instance_name() -> None:
    assert parse_env_example(DEPLOY_ENV_EXAMPLE)["ORCHESTRATOR_INSTANCE_NAME"] == ""
    assert parse_env_example(REPO_ROOT / ".env.example")["ORCHESTRATOR_INSTANCE_NAME"] == ""

    assert check_deploy(env_example_variables(), DEPLOY_ENV_EXAMPLE, ".env.example") == 0


def test_contract_marks_every_field_required() -> None:
    schemas = OverviewOut.model_json_schema(mode="serialization")["$defs"]
    top = OverviewOut.model_json_schema(mode="serialization")
    assert set(top["required"]) == TOP_KEYS
    for name, schema in schemas.items():
        assert set(schema.get("required", [])) == set(schema["properties"]), name


def test_operation_id_is_the_allow_listed_one() -> None:
    (route,) = overview_router.router.routes
    assert getattr(route, "name", None) == "read_overview"
    assert getattr(route, "path", None) == "/overview"
