"""A trajectory's Story file never comes back with the Run's Project values in clear
(issue #170 item 3; AD-34, AD-5, hard rule 5), against the running stack.

The unit suite proves the redaction at write and at read over fakes. Only the running stack
proves the chain: a value stored encrypted through `POST /projects`, decrypted by the walker's
`run_values`, removed from the committed Story file before the append-only `trajectory` row
is written, and absent from `GET /projects/{id}/trajectories.jsonl`. The export redacts at
read as well, so the write is proven on the stored `trajectory.story_file` row, read from the
database as the other e2e modules read theirs.

It runs the gates fixture on the `fake` harness (`ORCH_TEST_MODE=1`): story 1 blocks, the
Operator answers, and the second dispatch echoes its prompt — the Answer clause quoting the
Operator's words — into the Story file it commits. A Project holding those words as a
variable value is a Project whose value the agent wrote into the trajectory's Story file.
The workflow is the suite's own epic fixture (hard rule 6). The Run is cancelled, and waited
on, before the module ends, so it leaves no slot behind.
"""

from __future__ import annotations

import json
import os
from collections.abc import Iterator
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest

from orchestrator.infrastructure.db import (
    SQLAlchemyTrajectoryRepository,
    create_engine_from,
    create_session_factory,
)
from orchestrator.infrastructure.settings import Settings
from tests.e2e.helpers.gates_fixture import GatesFixture
from tests.e2e.helpers.templates import save_epic_pair
from tests.e2e.test_answer_signal import ANSWER, COMMIT_GUARD, poll_until, wait_for_park
from tests.e2e.test_project_value_redaction import stop
from tests.e2e.test_run_creation import PROJECTS, RUNS, clone_check

HTTP_OK = 200
HTTP_CREATED = 201
TIMEOUT_SECONDS = 10.0
REDACTION = "***"

SPEC_FOLDER = "specs/gates"
QUALITY_GATE = "sh check.sh"
DECLARED_BRANCH = "epics/gates"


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


@pytest.fixture(scope="module")
def sessions(settings: Settings) -> Iterator[Any]:
    engine = create_engine_from(settings)
    try:
        yield create_session_factory(engine)
    finally:
        engine.dispose()


@pytest.fixture(scope="module")
def recorded(
    api: httpx.Client, gates: GatesFixture, test_mode: None, sessions: Any
) -> dict[str, str]:
    """Story 1's trajectory Story file, as the export serves it and as the row stores it, in
    a Project whose variable value is the Operator's answer; the Run is cancelled before
    this returns."""
    project = api.post(
        PROJECTS,
        json={
            "name": f"e2e trajectory redaction {uuid4()}",
            "env_vars": [{"name": "E2E_REDACT", "value": ANSWER}],
        },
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
    template_name, _ = save_epic_pair(api, "e2e-trajectory-redaction")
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
        wait_for_park(api, run_id)
        answer = api.post(
            f"{RUNS}/{run_id}/signals", json={"kind": "answer", "payload": {"text": ANSWER}}
        )
        assert answer.status_code == HTTP_OK, answer.text
        poll_until(
            api,
            run_id,
            lambda detail: any(
                s["path"] == COMMIT_GUARD and s["status"] == "done" for s in detail["steps"]
            ),
            "story 1 reaching its commit guard after the Answer",
        )
        export = api.get(f"{PROJECTS}/{project_id}/trajectories.jsonl")
        assert export.status_code == HTTP_OK, export.text
        rows = [json.loads(line) for line in export.content.decode().splitlines()]
        row = next((r for r in rows if r["run_id"] == run_id), None)
        assert row is not None, f"no trajectory row for run {run_id}: {rows}"
        with sessions() as session:
            trajectories = SQLAlchemyTrajectoryRepository(session).list_for_project(
                UUID(project_id)
            )
            stored = [t.story_file for t in trajectories if str(t.run_id) == run_id]
        assert len(stored) == 1, f"trajectory rows stored for run {run_id}: {len(stored)}"
        return {"exported": row["story_file"], "stored": stored[0]}
    finally:
        stop(api, run_id)


def test_the_exported_story_file_carries_no_project_value(recorded: dict[str, str]) -> None:
    story_file = recorded["exported"]

    assert "status: done" in story_file
    assert ANSWER not in story_file
    assert REDACTION in story_file


def test_the_stored_story_file_carries_no_project_value(recorded: dict[str, str]) -> None:
    """The export redacts at read too, so only the stored row proves the write."""
    story_file = recorded["stored"]

    assert "status: done" in story_file
    assert ANSWER not in story_file
    assert REDACTION in story_file
