"""A Run with under one cent of budget dispatches nothing and parks `budget` (issue #97).

`POST /runs` accepts any budget over zero, so `"0.005"` is a legal Run. The claude adapter
renders its cap in cents, and half a cent becomes `--max-budget-usd 0.00`, which the CLI
rejects as a crash. The fake harness accepts that amount, so what is asserted here is the
orchestrator's own decision: the first `agent` row of the plan (`spec-gate`, which runs before
the stories loop) parks `budget` before any harness starts, the row is `error` (the raise
re-queues it, AD-13), story 1's build row is still `planned`, and the Run has spent nothing.

Needs `ORCH_TEST_MODE=1` on the stack (`docker-compose.e2e.yml` sets it, `make e2e` uses it).
The Run is cancelled at the end so it holds neither a global slot nor its Repository's
partition (AD-12).
"""

from __future__ import annotations

import os
from collections.abc import Iterator
from decimal import Decimal
from typing import Any
from uuid import uuid4

import httpx
import pytest

from orchestrator.infrastructure.settings import Settings
from tests.e2e.helpers.gates_fixture import GatesFixture
from tests.e2e.helpers.templates import save_epic_pair
from tests.e2e.test_answer_signal import poll_until, step_status
from tests.e2e.test_run_creation import PROJECTS, RUNS, clone_check, create_project

HTTP_OK = 200
HTTP_CREATED = 201
TIMEOUT_SECONDS = 10.0

SPEC_FOLDER = "specs/gates"
QUALITY_GATE = "sh check.sh"
DECLARED_BRANCH = "epics/gates-spent"

FIRST_AGENT_ROW = "spec-gate"
STORY_1_BUILD = "stories[0].build"

#: Over zero, so `POST /runs` accepts it, and under the one cent a harness can be handed.
SUB_CENT_BUDGET = "0.005"


@pytest.fixture(scope="module")
def settings(stack: str) -> Settings:
    return Settings()


@pytest.fixture(scope="module")
def api(stack: str, bearer: dict[str, str]) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=TIMEOUT_SECONDS) as client:
        yield client


@pytest.fixture(scope="module")
def gates(settings: Settings) -> GatesFixture:
    value = os.environ.get("BMAD_VERSION")
    if not value:
        pytest.fail(
            "BMAD_VERSION is not set: the gates fixture's `_bmad/` manifest has to state the "
            "version this instance pins (`make e2e` exports it from .env.e2e)"
        )
    return GatesFixture(settings.work_dir, value)


@pytest.fixture(scope="module")
def test_mode(api: httpx.Client) -> None:
    response = api.get("/api/v1/harnesses")
    assert response.status_code == HTTP_OK, response.text
    rows = {item["name"]: item for item in response.json()["items"]}
    assert "fake" in rows, (
        "the `fake` harness is not seeded: this gate needs ORCH_TEST_MODE=1 on the stack "
        "(docker-compose.e2e.yml sets it; `make e2e` is the target that uses it)"
    )
    assert rows["fake"]["enabled"] is True, rows["fake"]


@pytest.fixture(scope="module")
def spent(api: httpx.Client, gates: GatesFixture, test_mode: None) -> Iterator[dict[str, Any]]:
    """A Run created with half a cent, walked until it parks `budget`."""
    project_id = create_project(api)
    created = api.post(
        f"{PROJECTS}/{project_id}/repositories",
        json={
            "url": gates.make(),
            "default_branch": "main",
            "quality_gate_command": QUALITY_GATE,
            "unit_test_command": QUALITY_GATE,
        },
    )
    assert created.status_code == HTTP_CREATED, created.text
    repository_id = str(created.json()["id"])
    clone_check(api, repository_id)

    template_name, _ = save_epic_pair(api, "e2e-gates-spent")

    started = api.post(
        RUNS,
        json={
            "template_name": template_name,
            "template_version": 1,
            "project_id": project_id,
            "repository_id": repository_id,
            "base_branch": "main",
            "budget_usd": SUB_CENT_BUDGET,
            "harness": "fake",
            "inputs": {"spec_folder": SPEC_FOLDER, "branch": f"{DECLARED_BRANCH}-{uuid4().hex}"},
        },
    )
    assert started.status_code == HTTP_CREATED, started.text
    run_id = str(started.json()["run"]["id"])
    try:
        yield poll_until(
            api,
            run_id,
            lambda detail: (detail["alert"] or {}).get("park_kind") == "budget",
            "the Run parking on its budget before the first agent dispatch",
        )
    finally:
        api.post(f"{RUNS}/{run_id}/signals", json={"kind": "cancel"})


def test_the_first_agent_row_parks_budget_as_an_error_before_any_dispatch(
    spent: dict[str, Any],
) -> None:
    """Without the check the fake dispatches this row and spends a `$0.02` attempt."""
    assert spent["run"]["status"] == "needs_you"
    assert step_status(spent, FIRST_AGENT_ROW) == "error"
    assert step_status(spent, STORY_1_BUILD) == "planned"
    assert spent["alert"]["reason"].startswith("budget $0.00 / $")


def test_no_harness_ran_so_the_run_spent_nothing(spent: dict[str, Any]) -> None:
    cost = spent["cost"]

    assert Decimal(cost["spent_usd"]) == Decimal("0")
    assert cost["tokens_in"] == 0
    assert cost["tokens_out"] == 0


def test_the_stop_offers_the_raise(spent: dict[str, Any]) -> None:
    assert "budget_raise" in spent["admitted_signals"]
