"""`GET /initiatives/{id}/history` over ASGI on the shared fakes (ARCH-7).

Pairs `api/routers/initiative_history.py` and `api/schemas/initiative_history.py`.
"""

from __future__ import annotations

from base64 import urlsafe_b64encode
from datetime import timedelta
from uuid import UUID

import httpx
import pytest
from fastapi import FastAPI

from orchestrator.api.providers_initiatives import initiative_read_ports
from orchestrator.api.routers import initiative_history as history_router
from orchestrator.api.schemas.initiative_history import InitiativeHistoryOut
from orchestrator.application.use_cases.initiative_views import InitiativeReadPorts
from orchestrator.domain.entities.gate_record import GateRecord
from orchestrator.domain.entities.initiative import Initiative
from orchestrator.domain.ids import new_id
from orchestrator.infrastructure.settings import Settings
from orchestrator.main import create_app
from tests.unit.application.initiative_read_world import ReadWorld
from tests.unit.initiative_fixtures import AT

HTTP_OK = 200
HTTP_UNAUTHORIZED = 401
HTTP_NOT_FOUND = 404
HTTP_UNPROCESSABLE = 422
PROBLEM = "application/problem+json"
ITEM_FIELDS = {
    "id",
    "at",
    "path",
    "event",
    "actor",
    "text",
    "attempt_n",
    "mode",
    "run_id",
    "round",
    "workflow",
    "workflow_name",
}


class Harness:
    def __init__(self, env: dict[str, str]) -> None:
        self.world = ReadWorld()
        self.token = env["ORCHESTRATOR_TOKEN"]
        self.app: FastAPI = create_app(Settings())
        self.app.dependency_overrides[initiative_read_ports] = self._reads

    def _reads(self) -> InitiativeReadPorts:
        return self.world.ports

    def client(self, *, authorized: bool = True) -> httpx.AsyncClient:
        headers = {"Authorization": f"Bearer {self.token}"} if authorized else {}
        return httpx.AsyncClient(
            transport=httpx.ASGITransport(app=self.app, raise_app_exceptions=False),
            base_url="http://backend-api",
            headers=headers,
        )


@pytest.fixture
def harness(env: dict[str, str]) -> Harness:
    return Harness(env)


def seeded(world: ReadWorld, **payload: object) -> tuple[Initiative, GateRecord]:
    initiative = world.initiative()
    run = world.run(initiative, position=2)
    line = GateRecord(
        id=new_id(),
        run_id=run.id,
        at=AT + timedelta(minutes=5),
        path="steps[1]",
        event="continue",
        actor="operator",
        text="accepted",
        attempt_n=2,
        payload=dict(payload),
    )
    world.records.add(line)
    return initiative, line


def path_of(initiative_id: UUID) -> str:
    return f"/api/v1/initiatives/{initiative_id}/history"


def token(raw: str) -> str:
    return urlsafe_b64encode(raw.encode()).decode()


async def test_refusals(harness: Harness) -> None:
    initiative, _ = seeded(harness.world)
    path = path_of(initiative.id)

    async with harness.client() as client:
        answers = [
            await client.get(path, params={"limit": 0}),
            await client.get(path, params={"limit": 201}),
            await client.get(path, params={"cursor": "%%%"}),
        ]
        unknown = await client.get(path_of(new_id()))

    for answer in answers:
        assert answer.status_code == HTTP_UNPROCESSABLE
        assert answer.headers["content-type"].startswith(PROBLEM)
    assert unknown.status_code == HTTP_NOT_FOUND
    assert unknown.headers["content-type"].startswith(PROBLEM)


async def test_malformed_cursor(harness: Harness) -> None:
    initiative, _ = seeded(harness.world)
    good_id = new_id()
    cursors = [
        "not base64 at all!",
        token(f"2026-11-24T09:00:00+00:00{good_id}"),
        token(f"yesterday|{good_id}"),
        token(f"2026-11-24T09:00:00|{good_id}"),
        token("2026-11-24T09:00:00+00:00|not-a-uuid"),
    ]

    async with harness.client() as client:
        answers = [
            await client.get(path_of(initiative.id), params={"cursor": cursor})
            for cursor in cursors
        ]

    for answer in answers:
        assert answer.status_code == HTTP_UNPROCESSABLE
        assert answer.headers["content-type"].startswith(PROBLEM)


async def test_item_shape_and_redaction(harness: Harness) -> None:
    initiative, line = seeded(
        harness.world, mode="session", budget_usd="5", accepted_paths=["tests/a.py"]
    )

    async with harness.client() as client:
        answer = await client.get(path_of(initiative.id))

    assert answer.status_code == HTTP_OK
    body = answer.json()
    assert set(body) == {"items", "next_cursor", "total"}
    assert (body["next_cursor"], body["total"]) == (None, 1)
    [item] = body["items"]
    assert set(item) == ITEM_FIELDS
    assert "payload" not in item
    assert item == {
        "id": str(line.id),
        "at": "2026-11-24T09:05:00Z",
        "path": "steps[1]",
        "event": "continue",
        "actor": "operator",
        "text": "accepted",
        "attempt_n": 2,
        "mode": "session",
        "run_id": str(line.run_id),
        "round": 1,
        "workflow": 2,
        "workflow_name": "build",
    }


async def test_read_only(harness: Harness) -> None:
    world = harness.world
    initiative, _ = seeded(world)
    opened = world.initiatives.get(initiative.id).last_opened_at  # type: ignore[union-attr]
    count = len(world.records.records)
    world.records.calls.clear()

    async with harness.client() as client:
        answer = await client.get(path_of(initiative.id))

    assert answer.status_code == HTTP_OK
    assert world.initiatives.get(initiative.id).last_opened_at == opened  # type: ignore[union-attr]
    assert len(world.records.records) == count
    assert all(call[0] != "add" for call in world.records.calls)


async def test_unauthenticated_and_published(harness: Harness) -> None:
    initiative, _ = seeded(harness.world)

    async with harness.client(authorized=False) as client:
        answer = await client.get(path_of(initiative.id))

    assert answer.status_code == HTTP_UNAUTHORIZED
    operation = harness.app.openapi()["paths"]["/api/v1/initiatives/{initiative_id}/history"]["get"]
    assert {"401", "404", "422"} <= set(operation["responses"])
    ok = operation["responses"]["200"]["content"]["application/json"]["schema"]
    assert ok["$ref"].endswith(f"/{InitiativeHistoryOut.__name__}")
    assert [route.path for route in history_router.router.routes] == [  # type: ignore[attr-defined]
        "/initiatives/{initiative_id}/history"
    ]
