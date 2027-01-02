"""A park reason an agent wrote never comes back with the Run's Project values in clear
(issue #163; AD-34, AD-5, hard rule 5), against the running stack.

The unit suite proves the redaction where the reason is made, over fakes. Only the running
stack proves the chain: a value stored encrypted through `POST /projects`, decrypted into the
walker's `run_env`, and removed from the `## Auto Run Result` section a `blocked` Story file
carries before it becomes the stored park reason the Run detail, MCP and the chat post read.

It runs the gates fixture on the `fake` harness (`ORCH_TEST_MODE=1`): story 1's first dispatch
writes a `blocked` Story file whose `Blocking condition:` is `CONDITION`, so a Project holding
that text as a variable value is a Project whose value the agent wrote into its reason. The
workflow is the suite's own epic fixture (hard rule 6). Each Run is cancelled, and waited on,
before the module ends, so it leaves no slot behind.
"""

from __future__ import annotations

import os
import time
from collections.abc import Iterator
from typing import Any
from uuid import uuid4

import httpx
import pytest

from orchestrator.infrastructure.settings import Settings
from tests.e2e.helpers.gates_fixture import GatesFixture
from tests.e2e.helpers.templates import save_epic_pair
from tests.e2e.test_project_value_redaction import stop
from tests.e2e.test_run_creation import PROJECTS, RUNS, clone_check

HTTP_OK = 200
HTTP_CREATED = 201
TIMEOUT_SECONDS = 10.0
RUN_TIMEOUT_SECONDS = 300.0
POLL_INTERVAL_SECONDS = 1.0
REDACTION = "***"

SPEC_FOLDER = "specs/gates"
QUALITY_GATE = "sh check.sh"
DECLARED_BRANCH = "epics/gates"
BUILD = "stories[0].build"
#: The `Blocking condition:` the gates fixture's story 1 writes on its first dispatch.
CONDITION = "intent gap"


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
    """Fail by name when the stack is not in test mode, rather than timing out later."""
    response = api.get("/api/v1/harnesses")
    assert response.status_code == HTTP_OK, response.text
    rows = {item["name"]: item for item in response.json()["items"]}
    assert "fake" in rows, (
        "the `fake` harness is not seeded: this gate needs ORCH_TEST_MODE=1 on the stack "
        "(docker-compose.e2e.yml sets it; `make e2e` is the target that uses it)"
    )
    assert rows["fake"]["enabled"] is True, rows["fake"]


def detail_of(api: httpx.Client, run_id: str) -> dict[str, Any]:
    response = api.get(f"{RUNS}/{run_id}/detail")
    assert response.status_code == HTTP_OK, response.text
    return dict(response.json())


def blocked(detail: dict[str, Any]) -> bool:
    build = next((s for s in detail["steps"] if s["path"] == BUILD), None)
    return (
        detail["run"]["status"] == "needs_you"
        and build is not None
        and (build["status"] == "blocked")
    )


def parked_reason(api: httpx.Client, gates: GatesFixture, env_vars: list[dict[str, str]]) -> str:
    """The stored park reason of a Run on the gates fixture, in a Project holding `env_vars`,
    once it parks `blocked` on story 1; the Run is cancelled before this returns."""
    project = api.post(
        PROJECTS, json={"name": f"e2e park redaction {uuid4()}", "env_vars": env_vars}
    )
    assert project.status_code == HTTP_CREATED, project.text
    project_id = str(project.json()["id"])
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
    template_name, _ = save_epic_pair(api, "e2e-park-redaction")
    started = api.post(
        RUNS,
        json={
            "template_name": template_name,
            "template_version": 1,
            "project_id": project_id,
            "repository_id": repository_id,
            "base_branch": "main",
            "budget_usd": "5",
            "harness": "fake",
            "inputs": {"spec_folder": SPEC_FOLDER, "branch": f"{DECLARED_BRANCH}-{uuid4().hex}"},
        },
    )
    assert started.status_code == HTTP_CREATED, started.text
    run_id = str(started.json()["run"]["id"])
    try:
        deadline = time.monotonic() + RUN_TIMEOUT_SECONDS
        detail = detail_of(api, run_id)
        while not blocked(detail) and time.monotonic() < deadline:
            time.sleep(POLL_INTERVAL_SECONDS)
            detail = detail_of(api, run_id)
        alert = detail["alert"] or {}
        assert blocked(detail), (
            f"run {run_id} did not park blocked on {BUILD} within {RUN_TIMEOUT_SECONDS:.0f}s: "
            f"{detail['run']['status']} at {alert.get('park_kind')}: {alert.get('reason')}"
        )
        assert alert["park_kind"] == "blocked", alert
        return str(alert["reason"])
    finally:
        stop(api, run_id)


def test_a_project_value_in_a_blocked_story_files_condition_is_redacted_in_the_park_reason(
    api: httpx.Client, gates: GatesFixture, test_mode: None
) -> None:
    reason = parked_reason(api, gates, [{"name": "E2E_REDACT", "value": CONDITION}])

    assert f"Blocking condition: {REDACTION}" in reason
    assert CONDITION not in reason


def test_another_projects_run_parks_with_the_same_condition_in_clear(
    api: httpx.Client, gates: GatesFixture, test_mode: None
) -> None:
    reason = parked_reason(api, gates, [])

    assert f"Blocking condition: {CONDITION}" in reason
