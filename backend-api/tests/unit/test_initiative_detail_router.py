"""`GET /initiatives/{id}?opened=true` over ASGI on the shared fakes (story 6, epic 7; AC5)."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import httpx
import pytest
from fastapi import FastAPI

from orchestrator.api.providers_initiatives import initiative_read_ports, open_initiative_ports
from orchestrator.api.providers_metrics import metrics_home_ports, metrics_query_ports
from orchestrator.application.use_cases import metrics_read
from orchestrator.application.use_cases.initiative_totals import RunCost, run_cost
from orchestrator.application.use_cases.initiative_views import InitiativeReadPorts
from orchestrator.application.use_cases.metrics_read import MetricsQueryPorts, RunMetrics
from orchestrator.application.use_cases.metrics_spend import MetricsHomePorts
from orchestrator.application.use_cases.open_initiative import OpenInitiativePorts
from orchestrator.domain.ids import new_id
from orchestrator.domain.ports.git import Change
from orchestrator.infrastructure.settings import Settings
from orchestrator.main import create_app
from tests.unit.application.initiative_read_world import FOLDER, WORKTREE, ReadWorld
from tests.unit.application.test_initiative_start_next import parked
from tests.unit.fakes.clock import FakeClock
from tests.unit.fakes.git import FakeGit
from tests.unit.test_initiative_actions_router import Harness as ActionsHarness
from tests.unit.test_initiative_totals import Metered, store_cost

HTTP_OK = 200
HTTP_NOT_FOUND = 404
PRD = f"{FOLDER}/snake/PRD.md"
OPENED = datetime(2026, 11, 24, 21, 0, tzinfo=UTC)
TURN_ENDED = datetime(2026, 11, 24, 21, 30, tzinfo=UTC)
FIRST_READ = datetime(2026, 11, 24, 22, 0, tzinfo=UTC)


class RecordingUow:
    def commit(self) -> None:
        pass


class Harness:
    def __init__(self, env: dict[str, str]) -> None:
        self.world = ReadWorld(git=FakeGit(changes={WORKTREE: (Change(PRD, "added"),)}))
        self.token = env["ORCHESTRATOR_TOKEN"]
        self.app: FastAPI = create_app(Settings())
        self.app.dependency_overrides[initiative_read_ports] = self._reads
        self.app.dependency_overrides[open_initiative_ports] = self._opens
        # orchestrator-ui-rebuild 3-1, 2026-12-14: the detail read reads run costs (ARCH-1).
        self.metered = Metered(self.world)
        self.app.dependency_overrides[metrics_query_ports] = self._metrics

    def _metrics(self) -> MetricsQueryPorts:
        return self.metered.ports

    def _reads(self) -> InitiativeReadPorts:
        return self.world.ports

    def _opens(self, opened: bool = False) -> Iterator[OpenInitiativePorts | None]:
        if not opened:
            yield None
            return
        yield OpenInitiativePorts(self.world.initiatives, RecordingUow(), self.world.clock)  # type: ignore[arg-type]

    def client(self) -> httpx.AsyncClient:
        return httpx.AsyncClient(
            transport=httpx.ASGITransport(app=self.app, raise_app_exceptions=False),
            base_url="http://backend-api",
            headers={"Authorization": f"Bearer {self.token}"},
        )


@pytest.fixture
def harness(env: dict[str, str]) -> Harness:
    return Harness(env)


def snapshot(world: ReadWorld) -> tuple[object, ...]:
    return (
        dict(world.runs.runs),
        dict(world.steps.steps),
        dict(world.attempts.attempts),
        dict(world.records.records),
    )


def seeded(harness: Harness) -> str:
    world = harness.world
    initiative = world.initiative(last_opened_at=OPENED)
    run = world.run(initiative, status="running", worktree_path=WORKTREE)
    row = world.row(run, 1, status="running")
    world.turn(row, 1, start_sha="a", end_sha="b", ended_at=TURN_ENDED)
    world.clock = FakeClock(FIRST_READ)
    return f"/api/v1/initiatives/{initiative.id}"


def file_of(body: dict[str, object]) -> dict[str, object]:
    return body["workflows"][0]["steps"][0]["files"][0]  # type: ignore[index, return-value]


async def test_ac5_an_opened_read_marks_the_files_changed_since_the_previous_view(
    harness: Harness,
) -> None:
    path = seeded(harness)

    async with harness.client() as client:
        first = (await client.get(f"{path}?opened=true")).json()
        harness.world.clock.advance(60)
        second = (await client.get(f"{path}?opened=true")).json()

    assert file_of(first)["changed"] is True
    assert file_of(first)["time"] == "2026-11-24T21:30:00Z"
    assert file_of(first)["run_id"] is not None
    assert first["last_opened_at"] == "2026-11-24T22:00:00Z"
    assert file_of(second)["changed"] is False
    assert second["last_opened_at"] == "2026-11-24T22:01:00Z"


async def test_ac5_a_plain_read_writes_nothing(harness: Harness) -> None:
    path = seeded(harness)
    world = harness.world
    before = snapshot(world)

    async with harness.client() as client:
        body = (await client.get(path)).json()

    assert body["last_opened_at"] == "2026-11-24T21:00:00Z"
    assert file_of(body)["changed"] is True
    assert not [c for c in world.initiatives.calls if c[0] in ("update", "get_for_update")]
    assert snapshot(world) == before


async def test_the_body_carries_the_header_keys(harness: Harness) -> None:
    path = seeded(harness)

    async with harness.client() as client:
        body = (await client.get(path)).json()

    assert body["folder"] == f"{FOLDER}/snake"
    assert body["project"]["name"] == harness.world.project.name
    assert body["hub"]["slug"] == harness.world.hub.slug
    assert body["current_position"] == 1
    assert body["workflow_count"] == len(body["workflows"])
    assert body["sequence_fixed_at"] == body["created_at"]
    assert {"owners", "sessions", "current_step"} <= set(body)


@pytest.mark.parametrize("query", ["", "?opened=true"])
async def test_ac5_an_unknown_id_is_a_404_problem(harness: Harness, query: str) -> None:
    async with harness.client() as client:
        response = await client.get(f"/api/v1/initiatives/{new_id()}{query}")

    assert response.status_code == HTTP_NOT_FOUND
    assert response.headers["content-type"].startswith("application/problem+json")


async def test_an_opened_read_leaves_updated_at_the_list_order_and_the_oldest_wait(
    harness: Harness,
) -> None:
    # Operator ruling 2026-11-25 (story 6, epic 7 review): a view is not a change.
    world = harness.world
    older = world.initiative(slug="older", updated_at=OPENED)
    newer = world.initiative(slug="newer", updated_at=TURN_ENDED)
    for initiative in (older, newer):
        world.run(initiative, status="needs_you", park_kind="blocked", park_path="x")
    world.clock = FakeClock(FIRST_READ)

    async with harness.client() as client:
        before = (await client.get("/api/v1/initiatives")).json()
        opened = (await client.get(f"/api/v1/initiatives/{older.id}?opened=true")).json()
        after = (await client.get("/api/v1/initiatives")).json()

    stored = world.initiatives.get(older.id)
    assert stored is not None
    assert (stored.last_opened_at, stored.updated_at) == (FIRST_READ, OPENED)
    assert opened["last_opened_at"] == "2026-11-24T22:00:00Z"
    assert [r["slug"] for r in before["items"]] == ["newer", "older"]
    assert [r["slug"] for r in after["items"]] == ["newer", "older"]
    assert before["counts"]["oldest_wait_at"] == "2026-11-24T21:00:00Z"
    assert after["counts"]["oldest_wait_at"] == before["counts"]["oldest_wait_at"]


STARTED = datetime(2026, 11, 24, 20, 0, tzinfo=UTC)
WALL = 150


def costed(harness: Harness) -> tuple[str, Any, Any]:
    """A done spec Run with a partial stored cost, and a live build Run with no figure."""
    world = harness.world
    initiative = world.initiative(last_opened_at=OPENED)
    spec = world.run(
        initiative,
        status="done",
        started_at=STARTED,
        ended_at=STARTED + timedelta(seconds=WALL),
    )
    build = world.run(initiative, position=2, minutes=5, status="running", started_at=STARTED)
    harness.metered.cost(spec, "1.25", missing="partial", partial_n=2, partial_m=3)
    world.clock = FakeClock(FIRST_READ)
    return f"/api/v1/initiatives/{initiative.id}", spec, build


async def body_of(harness: Harness, path: str) -> dict[str, Any]:
    async with harness.client() as client:
        response = await client.get(path)
    assert response.status_code == HTTP_OK
    return response.json()  # type: ignore[no-any-return]


def runs_by_id(body: dict[str, Any]) -> dict[str, dict[str, Any]]:
    return {run["id"]: run for run in body["runs"]}


async def test_runs_carry_cost_usd(harness: Harness) -> None:
    path, spec, build = costed(harness)
    runs = runs_by_id(await body_of(harness, path))
    assert runs[str(spec.id)]["cost_usd"] == "1.250000"
    assert runs[str(build.id)]["cost_usd"] is None


async def test_runs_carry_cost_partial_n(harness: Harness) -> None:
    path, spec, build = costed(harness)
    runs = runs_by_id(await body_of(harness, path))
    assert runs[str(spec.id)]["cost_partial_n"] == 2  # noqa: PLR2004
    assert runs[str(build.id)]["cost_partial_n"] is None


async def test_runs_carry_cost_partial_m(harness: Harness) -> None:
    path, spec, build = costed(harness)
    runs = runs_by_id(await body_of(harness, path))
    assert runs[str(spec.id)]["cost_partial_m"] == 3  # noqa: PLR2004
    assert runs[str(build.id)]["cost_partial_m"] is None


async def test_runs_carry_their_shown_workflow(harness: Harness) -> None:
    path, spec, build = costed(harness)
    runs = runs_by_id(await body_of(harness, path))
    assert (runs[str(spec.id)]["workflow"], runs[str(build.id)]["workflow"]) == (1, 2)
    assert runs[str(build.id)]["position"] == 2  # noqa: PLR2004


async def test_runs_carry_wall_clock_seconds(harness: Harness) -> None:
    path, spec, build = costed(harness)
    runs = runs_by_id(await body_of(harness, path))
    assert runs[str(spec.id)]["wall_clock_seconds"] == WALL
    assert runs[str(build.id)]["wall_clock_seconds"] == int((FIRST_READ - STARTED).total_seconds())


async def test_the_body_carries_totals(harness: Harness) -> None:
    path, _, _ = costed(harness)
    body = await body_of(harness, path)
    assert body["totals"] == {
        "cost_usd": "1.250000",
        "cost_unrecorded_runs": 1,
        "cost_partial_runs": 1,
        "by_workflow": [
            {"position": 1, "cost_usd": "1.250000", "partial_runs": 1},
            {"position": 2, "cost_usd": None, "partial_runs": 0},
        ],
        "items_done": 0,
        "items_total": len([s for w in body["workflows"] for s in w["steps"]]),
        "items_unit": "steps",
        "needs_you": 0,
    }


async def test_wall_clock_matches_metrics_runs(harness: Harness) -> None:
    path, spec, build = costed(harness)
    world = harness.world

    def home() -> Iterator[MetricsHomePorts]:
        yield MetricsHomePorts(
            projects=world.projects,
            runs=world.runs,
            versions=harness.metered.versions,
            fact_sets=harness.metered.fact_sets,
            run_records=harness.metered.run_records,
            clock=world.clock,
        )

    harness.app.dependency_overrides[metrics_home_ports] = home
    async with harness.client() as client:
        detail = (await client.get(path)).json()
        listed = (await client.get(f"/api/v1/metrics/runs?project={world.project.id}")).json()

    shown = runs_by_id(detail)
    metrics = {item["id"]: item["wall_clock_seconds"] for item in listed["items"]}
    for run in (spec, build):
        assert shown[str(run.id)]["wall_clock_seconds"] == metrics[str(run.id)]


def expected_cost(ports: MetricsQueryPorts, run_id: str) -> RunCost:
    return run_cost(metrics_read.run_metrics(ports, UUID(run_id), None))


def assert_same_cost_fields(body: dict[str, Any], ports: MetricsQueryPorts) -> None:
    figures: list[Decimal] = []
    unrecorded = 0
    for run in body["runs"]:
        cost = expected_cost(ports, run["id"])
        assert run["cost_usd"] == (None if cost.cost_usd is None else f"{cost.cost_usd:.6f}")
        assert (run["cost_partial_n"], run["cost_partial_m"]) == (cost.partial_n, cost.partial_m)
        assert isinstance(run["workflow"], int)
        if cost.cost_usd is None:
            unrecorded += 1
        else:
            figures.append(cost.cost_usd)
    total = None if not figures else f"{sum(figures, Decimal(0)):.6f}"
    assert body["totals"]["cost_usd"] == total
    assert body["totals"]["cost_unrecorded_runs"] == unrecorded


async def test_write_routes_serve_same_cost_fields(harness: Harness, env: dict[str, str]) -> None:
    path, _, _ = costed(harness)
    read = await body_of(harness, path)
    assert_same_cost_fields(read, harness.metered.ports)

    actions = ActionsHarness(env)
    async with actions.client() as client:
        created = await client.post("/api/v1/initiatives", json=actions.body())
    assert_same_cost_fields(created.json(), actions._metrics())

    for action in ("cancel", "start-next"):
        actions = ActionsHarness(env)
        initiative, run = parked(actions.world)
        store_cost(actions.versions, run, "0.40")
        body = {"park_seq": run.park_seq} if action == "start-next" else None
        async with actions.client() as client:
            response = await client.post(f"/api/v1/initiatives/{initiative.id}/{action}", json=body)
        answered = response.json()
        assert_same_cost_fields(answered, actions._metrics())
        assert any(r["cost_usd"] is not None for r in answered["runs"]) == (action == "cancel")


async def test_cost_read_once_per_run_no_live_compute_for_ended(
    harness: Harness, monkeypatch: pytest.MonkeyPatch
) -> None:
    world = harness.world
    initiative = world.initiative()
    runs = [
        world.run(
            initiative,
            status=status,
            minutes=n,
            initiative_round=n + 1,
            started_at=STARTED,
            ended_at=STARTED,
        )
        for n, status in enumerate(["done", "failed", "cancelled"])
    ]
    live = world.run(initiative, position=2, status="running", minutes=5, started_at=STARTED)
    calls: list[UUID] = []
    computed: list[UUID] = []
    real_read = metrics_read.run_metrics
    real_live = metrics_read.live_values

    def spy_read(ports: MetricsQueryPorts, run_id: UUID, v: int | None) -> RunMetrics:
        calls.append(run_id)
        return real_read(ports, run_id, v)

    def spy_live(ports: Any, run_id: UUID) -> Any:
        computed.append(run_id)
        return real_live(ports, run_id)

    monkeypatch.setattr(metrics_read, "run_metrics", spy_read)
    monkeypatch.setattr(metrics_read, "live_values", spy_live)

    await body_of(harness, f"/api/v1/initiatives/{initiative.id}")

    assert sorted(calls) == sorted(run.id for run in [*runs, live])
    assert computed == [live.id]
