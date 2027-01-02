"""Every Run read answers `gate_spend_usd`, the figure the budget check compares, beside an
unchanged `spend_usd` (issue #41, 2027-01-01), over an ASGI transport with the shared fakes.
"""

from __future__ import annotations

from collections.abc import Iterator
from decimal import Decimal

import httpx
from fastapi import FastAPI

from orchestrator.api.providers import run_read_ports, run_view_ports, signal_effect_ports
from orchestrator.application.rules import budget
from orchestrator.application.use_cases.create_run import RunReadPorts
from orchestrator.application.use_cases.run_view_types import RunViewPorts
from orchestrator.application.use_cases.signals import SignalEffectPorts
from orchestrator.domain.entities.run import Run
from orchestrator.infrastructure.settings import Settings
from orchestrator.main import create_app
from tests.unit.application.test_record_attempt_spend_figures import World, settled, usage
from tests.unit.application.writer_fixtures import EPIC_PLAN, a_world, build_run
from tests.unit.application.writer_fixtures import World as WriterWorld
from tests.unit.fakes.clock import FakeClock
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.logs import FakeLogReader
from tests.unit.fakes.process import FakeProcessRunner
from tests.unit.fakes.projects import FakeProjectRepository, FakeRepositoryRepository
from tests.unit.fakes.runs import FakeGateRecordRepository

HTTP_OK = 200
RUNS = "/api/v1/runs"
BUILD = "stories[0].build"


def _app(env: dict[str, str]) -> FastAPI:
    return create_app(Settings(**{key.lower(): value for key, value in env.items()}))


def _client(app: FastAPI, env: dict[str, str]) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, raise_app_exceptions=False),
        base_url="http://backend-api",
        headers={"Authorization": f"Bearer {env['ORCHESTRATOR_TOKEN']}"},
    )


def _serve_reads(app: FastAPI, world: World) -> None:
    app.dependency_overrides[run_read_ports] = lambda: RunReadPorts(
        runs=world.h.runs, steps=world.h.steps
    )
    app.dependency_overrides[run_view_ports] = lambda: RunViewPorts(
        runs=world.h.runs,
        steps=world.h.steps,
        attempts=world.h.attempts,
        gate_records=FakeGateRecordRepository(),
        projects=FakeProjectRepository(),
        repositories=FakeRepositoryRepository(),
        logs=FakeLogReader(),
        clock=FakeClock(),
    )


def _settled_below_harness() -> tuple[World, Run]:
    world = World()
    run = world.record(world.attempt(), settled("1.00"), usage("3.00"))
    return world, run


async def test_the_run_read_answers_the_gate_figure_beside_the_spend(
    env: dict[str, str],
) -> None:
    world, run = _settled_below_harness()
    app = _app(env)
    _serve_reads(app, world)

    async with _client(app, env) as client:
        response = await client.get(f"{RUNS}/{run.id}")

    assert response.status_code == HTTP_OK, response.text
    body = response.json()
    assert body["spend_usd"] == "1.000000"
    assert body["gate_spend_usd"] == f"{budget.figure(run):.6f}" == "3.000000"
    assert body["gate_spend_usd"] != body["spend_usd"]


async def test_the_list_item_and_the_detail_run_carry_the_same_gate_figure(
    env: dict[str, str],
) -> None:
    world, run = _settled_below_harness()
    app = _app(env)
    _serve_reads(app, world)

    async with _client(app, env) as client:
        single = await client.get(f"{RUNS}/{run.id}")
        listed = await client.get(RUNS)
        detail = await client.get(f"{RUNS}/{run.id}/detail")

    assert listed.status_code == HTTP_OK, listed.text
    assert detail.status_code == HTTP_OK, detail.text
    expected = single.json()["gate_spend_usd"]
    (item,) = [item for item in listed.json()["items"] if item["id"] == str(run.id)]
    assert item["gate_spend_usd"] == expected == "3.000000"
    assert detail.json()["run"]["gate_spend_usd"] == expected


def _budget_parked() -> WriterWorld:
    fields: dict[str, Decimal] = {
        "gate_spend_usd": Decimal("9"),
        "spend_usd": Decimal("4"),
        "budget_usd": Decimal("5"),
    }
    park = budget.check(build_run("running", **fields))
    assert park is not None
    return a_world(
        "needs_you",
        EPIC_PLAN,
        {BUILD: "done"},
        park_kind="budget",
        park_path=BUILD,
        park_reason=park.reason,
        **fields,
    )


def _assert_names_the_park_figure(body: dict[str, str], reason: str) -> None:
    assert reason.startswith(f"budget ${Decimal(body['gate_spend_usd']):.2f} / ")
    assert body["gate_spend_usd"] == "9.000000"
    assert body["gate_spend_usd"] != body["spend_usd"]


async def test_the_signals_read_of_a_budget_park_answers_the_figure_the_park_names(
    env: dict[str, str],
) -> None:
    world = _budget_parked()
    app = _app(env)
    app.dependency_overrides[run_read_ports] = lambda: RunReadPorts(
        runs=world.ports.runs,
        steps=world.ports.steps,
    )

    async with _client(app, env) as client:
        response = await client.get(f"{RUNS}/{world.run.id}/signals")

    assert response.status_code == HTTP_OK, response.text
    _assert_names_the_park_figure(response.json(), world.run.park_reason)


async def test_a_budget_raise_answers_the_figure_the_park_names(env: dict[str, str]) -> None:
    world = _budget_parked()
    reason = world.run.park_reason
    app = _app(env)

    def effect_ports() -> Iterator[SignalEffectPorts]:
        yield SignalEffectPorts(
            signal=world.signal_ports,
            git=FakeGit(),
            process=FakeProcessRunner(),
            work_dir="/work",
            read_environment=lambda _run_id: None,
        )

    app.dependency_overrides[signal_effect_ports] = effect_ports
    app.dependency_overrides[run_read_ports] = lambda: RunReadPorts(
        runs=world.ports.runs,
        steps=world.ports.steps,
    )

    async with _client(app, env) as client:
        response = await client.post(
            f"{RUNS}/{world.run.id}/signals",
            json={"kind": "budget_raise", "payload": {"budget_usd": "20"}},
        )

    assert response.status_code == HTTP_OK, response.text
    _assert_names_the_park_figure(response.json(), reason)


async def test_a_run_with_no_attempts_reads_both_figures_as_zero(env: dict[str, str]) -> None:
    world = World()
    app = _app(env)
    _serve_reads(app, world)

    async with _client(app, env) as client:
        response = await client.get(f"{RUNS}/{world.run.id}")

    assert response.status_code == HTTP_OK, response.text
    body = response.json()
    assert body["spend_usd"] == body["gate_spend_usd"] == "0.000000"
