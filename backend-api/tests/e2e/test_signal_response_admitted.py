"""The signal POST answers with the `admitted_signals` a read of the Run lists (issue #107).

On the scripted harness, a Run parks `budget` over story 1's own `blocked` build row (the
gates fixture's first dispatch costs `$0.02`). A `budget_raise` above the spend leaves it
`needs_you` on the Question (AD-13), so the POST body must offer `answer`, exactly as a
`GET /runs/{id}` made right after it does — a client such as the MCP `send_signal` tool acts
on that body.

Needs `ORCH_TEST_MODE=1` on the stack (`docker-compose.e2e.yml` sets it, `make e2e` uses it).
The Run is cancelled at the end so it holds neither a global slot nor its Repository's
partition (AD-12).
"""

from __future__ import annotations

import os
from collections.abc import Iterator
from typing import Any
from uuid import uuid4

import httpx
import pytest

from orchestrator.infrastructure.settings import Settings
from tests.e2e.helpers.gates_fixture import GatesFixture
from tests.e2e.helpers.templates import save_epic_pair
from tests.e2e.test_answer_signal import poll_until
from tests.e2e.test_run_creation import PROJECTS, RUNS, clone_check, create_project

HTTP_OK = 200
HTTP_CREATED = 201
TIMEOUT_SECONDS = 10.0

SPEC_FOLDER = "specs/gates"
QUALITY_GATE = "sh check.sh"
DECLARED_BRANCH = "epics/gates"

#: At least one cent, so the first dispatch runs, and under its `$0.02`, so story 1 routes
#: `blocked` and parks `budget`. Issue #97 (2026-12-31): a budget under one cent, the old
#: `"0.005"`, parks `budget` before any dispatch, and a raise then re-queues the row.
STARTING_BUDGET = "0.015"
#: One cent over the spend after attempt 1; nothing is dispatched by the raise itself.
RAISED_BUDGET = "0.03"


@pytest.fixture(scope="module")
def api(stack: str, bearer: dict[str, str]) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=TIMEOUT_SECONDS) as client:
        yield client


@pytest.fixture(scope="module")
def gates(stack: str) -> GatesFixture:
    bmad_version = os.environ.get("BMAD_VERSION")
    if not bmad_version:
        pytest.fail(
            "BMAD_VERSION is not set: the gates fixture's `_bmad/` manifest has to state the "
            "version this instance pins (`make e2e` exports it from .env.e2e)"
        )
    return GatesFixture(Settings().work_dir, bmad_version)


@pytest.fixture(scope="module")
def over_budget(api: httpx.Client, gates: GatesFixture) -> Iterator[str]:
    """A Run walked until it parks `budget` over story 1's own `blocked` row."""
    harnesses = api.get("/api/v1/harnesses")
    assert harnesses.status_code == HTTP_OK, harnesses.text
    fake = {item["name"]: item for item in harnesses.json()["items"]}.get("fake")
    assert fake is not None and fake["enabled"] is True, (
        "the `fake` harness is not enabled: this gate needs ORCH_TEST_MODE=1 on the stack"
    )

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

    template_name, _ = save_epic_pair(api, "e2e-gates-signal-response")
    started = api.post(
        RUNS,
        json={
            "template_name": template_name,
            "template_version": 1,
            "project_id": project_id,
            "repository_id": repository_id,
            "base_branch": "main",
            "budget_usd": STARTING_BUDGET,
            "harness": "fake",
            "inputs": {"spec_folder": SPEC_FOLDER, "branch": f"{DECLARED_BRANCH}-{uuid4().hex}"},
        },
    )
    assert started.status_code == HTTP_CREATED, started.text
    run_id = str(started.json()["run"]["id"])
    try:
        poll_until(
            api,
            run_id,
            lambda detail: (detail["alert"] or {}).get("park_kind") == "budget",
            "the Run parking on its budget during story 1",
        )
        yield run_id
    finally:
        api.post(f"{RUNS}/{run_id}/signals", json={"kind": "cancel"})


def test_the_raise_response_admits_what_a_read_made_right_after_lists(
    api: httpx.Client, over_budget: str
) -> None:
    posted = api.post(
        f"{RUNS}/{over_budget}/signals",
        json={"kind": "budget_raise", "payload": {"budget_usd": RAISED_BUDGET}},
    )
    read = api.get(f"{RUNS}/{over_budget}")

    assert posted.status_code == HTTP_OK, posted.text
    assert read.status_code == HTTP_OK, read.text
    body: dict[str, Any] = posted.json()
    assert body["status"] == "needs_you"
    assert "answer" in body["admitted_signals"]
    assert body["admitted_signals"] == read.json()["admitted_signals"]
