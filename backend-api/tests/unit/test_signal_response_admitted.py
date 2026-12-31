"""The body of `POST /api/v1/runs/{run_id}/signals` lists the Run's admitted signals the
way a read of the Run does (issue #107, 2026-12-31; AD-13).

A signal that leaves the Run `needs_you` on a stop answers with a Run whose stop is the
parked row's own: the POST body and a `GET /runs/{id}` made right after it carry the same
`admitted_signals`.
"""

from __future__ import annotations

from collections.abc import Iterator
from decimal import Decimal

import httpx
from fastapi import FastAPI

from orchestrator.api.providers import run_read_ports, signal_effect_ports
from orchestrator.api.providers_session import session_ports
from orchestrator.application.use_cases.create_run import RunReadPorts
from orchestrator.application.use_cases.signals import SignalEffectPorts
from orchestrator.domain.ports.git import Change
from orchestrator.infrastructure.settings import Settings
from orchestrator.main import create_app
from tests.unit.application.session_fixtures import (
    HEAD_SHA,
    MODEL,
    SPEC_FOLDER,
    WORKTREE,
    a_session_world,
)
from tests.unit.application.writer_fixtures import EPIC_PLAN, a_world
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.process import FakeProcessRunner

HTTP_OK = 200
RUNS = "/api/v1/runs"
BUILD = "stories[0].build"
STORIES = f"{SPEC_FOLDER}/stories.yaml"


def _client(app: FastAPI, token: str) -> httpx.AsyncClient:
    return httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app, raise_app_exceptions=False),
        base_url="http://backend-api",
        headers={"Authorization": f"Bearer {token}"},
    )


async def test_a_budget_raise_over_a_blocked_agent_row_answers_with_the_reads_admitted_signals(
    env: dict[str, str],
) -> None:
    world = a_world(
        "needs_you",
        EPIC_PLAN,
        {BUILD: "blocked"},
        park_kind="budget",
        park_path=BUILD,
        park_reason="budget $9.00 / $5.00",
        spend_usd=Decimal("9"),
        gate_spend_usd=Decimal("9"),
        budget_usd=Decimal("5"),
    )
    app = create_app(Settings(**{key.lower(): value for key, value in env.items()}))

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
        runs=world.ports.runs, steps=world.ports.steps
    )

    async with _client(app, env["ORCHESTRATOR_TOKEN"]) as client:
        posted = await client.post(
            f"{RUNS}/{world.run.id}/signals",
            json={"kind": "budget_raise", "payload": {"budget_usd": "60"}},
        )
        read = await client.get(f"{RUNS}/{world.run.id}")

    assert posted.status_code == HTTP_OK, posted.text
    assert read.status_code == HTTP_OK, read.text
    assert posted.json()["status"] == "needs_you"
    assert "answer" in read.json()["admitted_signals"]
    assert "answer" in posted.json()["admitted_signals"]
    assert posted.json()["admitted_signals"] == read.json()["admitted_signals"]


async def test_the_signals_read_of_a_budget_park_over_a_done_row_admits_what_the_run_read_admits(
    env: dict[str, str],
) -> None:
    """Issue #107: `GET /runs/{id}/signals` maps the Run as `GET /runs/{id}` does, so a
    budget park over a row that already routed `done` offers no `skip_step` on either."""
    world = a_world(
        "needs_you",
        EPIC_PLAN,
        {BUILD: "done"},
        park_kind="budget",
        park_path=BUILD,
        park_reason="budget $9.00 / $5.00",
        spend_usd=Decimal("9"),
        gate_spend_usd=Decimal("9"),
        budget_usd=Decimal("5"),
    )
    app = create_app(Settings(**{key.lower(): value for key, value in env.items()}))
    app.dependency_overrides[run_read_ports] = lambda: RunReadPorts(
        runs=world.ports.runs, steps=world.ports.steps
    )

    async with _client(app, env["ORCHESTRATOR_TOKEN"]) as client:
        run_read = await client.get(f"{RUNS}/{world.run.id}")
        signals_read = await client.get(f"{RUNS}/{world.run.id}/signals")

    assert run_read.status_code == HTTP_OK, run_read.text
    assert signals_read.status_code == HTTP_OK, signals_read.text
    assert "skip_step" not in run_read.json()["admitted_signals"]
    assert signals_read.json()["admitted_signals"] == run_read.json()["admitted_signals"]


async def test_a_session_end_at_a_blocked_agent_stop_answers_with_the_reads_admitted_signals(
    env: dict[str, str],
) -> None:
    git = FakeGit(
        changes={WORKTREE: (Change(path=STORIES, kind="modified"),)},
        statuses={WORKTREE: ""},
        heads={WORKTREE: [HEAD_SHA]},
    )
    session = a_session_world(git=git)
    app = create_app(Settings(**{key.lower(): value for key, value in env.items()}))

    def effect_ports() -> Iterator[SignalEffectPorts]:
        yield session.ports

    app.dependency_overrides[signal_effect_ports] = effect_ports
    app.dependency_overrides[session_ports] = lambda: session_ports(session.ports)
    app.dependency_overrides[run_read_ports] = lambda: RunReadPorts(
        runs=session.world.ports.runs, steps=session.world.ports.steps
    )
    run_id = session.world.run.id
    start = {
        "kind": "session_start",
        "payload": {"scope": "story", "harness": "claude", "model": MODEL},
    }

    async with _client(app, env["ORCHESTRATOR_TOKEN"]) as client:
        started = await client.post(f"{RUNS}/{run_id}/signals", json=start)
        session.turn()
        ended = await client.post(
            f"{RUNS}/{run_id}/signals",
            json={"kind": "session_end", "payload": {"confirmed_paths": [STORIES]}},
        )
        read = await client.get(f"{RUNS}/{run_id}")

    assert started.status_code == HTTP_OK, started.text
    assert ended.status_code == HTTP_OK, ended.text
    assert read.status_code == HTTP_OK, read.text
    assert ended.json()["status"] == "needs_you"
    assert "answer" in read.json()["admitted_signals"]
    assert ended.json()["admitted_signals"] == read.json()["admitted_signals"]
