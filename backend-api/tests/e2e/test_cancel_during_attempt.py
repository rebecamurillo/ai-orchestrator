"""A cancel sent while an agent attempt runs stays a cancel (issue #143, AD-8).

The unit suite proves the walker's spend write re-reads the Run under its row lock. What only
the running stack settles: a real `cancel` committed by `signal_run` while the scripted
harness sleeps, a real process-group kill, and the walker's in-flight durable step that still
prices the attempt afterwards. Before the fix that write put the pre-attempt `running` back
over `cancelled`, so the Run read `running` forever and `/instance/activity` listed its row as
working, which refused every hold.

The case proves the spend write ran: the attempt's `attempt_end` gateway read is stored in the
same commit as the Run's spend columns, and `GET /runs/{id}/metrics/gateway-reads` lists it. A
cancel can also remove the worktree before the walker's tail reaches that write; the tail then
raises, nothing overwrites the cancel, and the end state alone would pass without the fix. The
test fails by name in that case rather than pass without exercising the write. Whether the
write re-read the Run under its lock, rather than happening to run before the cancel, only the
unit test `test_agent_tail_spend_keeps_cancel.py` pins.

Runs on the `fake` harness (`ORCH_TEST_MODE=1`, set by `docker-compose.e2e.yml`). The template
is a fresh name this module owns and the repository a fresh bare origin whose `.fake-harness/`
scripts the attempt (hard rule 6).
"""

from __future__ import annotations

import time
from collections.abc import Iterator
from typing import Any
from uuid import UUID, uuid4

import httpx
import pytest

from orchestrator.domain.entities.run import Run
from orchestrator.infrastructure.db import (
    SQLAlchemyAttemptRepository,
    SQLAlchemyRunRepository,
    SQLAlchemyStepRunRepository,
    create_engine_from,
    create_session_factory,
)
from orchestrator.infrastructure.settings import Settings
from tests.e2e.test_conversation_stop import (
    HTTP_CREATED,
    HTTP_OK,
    QUICK,
    SIGNAL_TIMEOUT_SECONDS,
    TIMEOUT_SECONDS,
    detail_of,
    talking_origin,
    wait_for,
)
from tests.e2e.test_run_creation import (
    RUNS,
    TEMPLATES,
    clone_check,
    create_project,
    create_repository,
    project_id_of,
    run_payload,
)

ACTIVITY = "/api/v1/instance/activity"
BUILD = "build"
#: Long enough for the cancel to land mid-attempt, short enough that an attempt the cancel
#: could not kill (its process group not recorded yet) still ends well inside `wait_for`'s
#: 120 s on a loaded runner.
HELD = "sleep_seconds: 15\n"
#: The spend write follows the attempt's end within milliseconds; this bounds the wait for
#: its gateway read without spending `wait_for`'s 120 s when the tail never reached it.
SPEND_WRITE_SECONDS = 20.0
#: How long the Run must keep reading `cancelled` once the spend write has committed.
OBSERVATION_SECONDS = 5.0
POLL_INTERVAL_SECONDS = 0.5

TEMPLATE = """name: @NAME@
version: 1
description: e2e issue 143 cancel during an agent attempt
inputs:
  project:     { type: project,    required: true }
  repository:  { type: repository, required: true }
  base_branch: { type: string,     required: true }
steps:
  - id: checkout
    uses: git.worktree
    with: { base: '{{base_branch}}', branch: 'e2e/cancel-@NAME@' }
    gate: deterministic
  - id: build
    uses: agent
    gate: liveness
"""


@pytest.fixture(scope="module")
def settings(stack: str) -> Settings:
    return Settings()


@pytest.fixture(scope="module")
def api(stack: str, bearer: dict[str, str]) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=TIMEOUT_SECONDS) as client:
        yield client


@pytest.fixture(scope="module")
def sessions(settings: Settings) -> Iterator[Any]:
    engine = create_engine_from(settings)
    try:
        yield create_session_factory(engine)
    finally:
        engine.dispose()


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


def run_of(sessions: Any, run_id: str) -> Run:
    with sessions() as session:
        run = SQLAlchemyRunRepository(session).get(UUID(run_id))
    assert run is not None
    return run


def attempt_status(sessions: Any, run_id: str) -> tuple[str | None, bool, bool]:
    """The build row's latest attempt: its status, whether its process group is recorded (a
    cancel kills only a recorded one), and whether it has ended."""
    with sessions() as session:
        step = next(
            (
                entry
                for entry in SQLAlchemyStepRunRepository(session).list_for_run(UUID(run_id))
                if entry.path == BUILD
            ),
            None,
        )
        if step is None:
            return None, False, False
        attempts = SQLAlchemyAttemptRepository(session).list_for_row(step.id)
    if not attempts:
        return None, False, False
    latest = attempts[-1]
    return latest.status, latest.pgid is not None, latest.ended_at is not None


def working_for(api: httpx.Client, run_id: str) -> list[dict[str, Any]]:
    response = api.get(ACTIVITY)
    assert response.status_code == HTTP_OK, response.text
    return [step for step in response.json()["working"] if step["run_id"] == run_id]


def attempt_end_reads(api: httpx.Client, run_id: str) -> list[dict[str, Any]]:
    """The build attempts' gateway reads the walker's spend write stored (`attempt_end`)."""
    response = api.get(f"{RUNS}/{run_id}/metrics/gateway-reads")
    assert response.status_code == HTTP_OK, response.text
    return [
        read
        for item in response.json()["items"]
        if item["row_path"] == BUILD
        for read in item["reads"]
        if read["trigger"] == "attempt_end"
    ]


@pytest.fixture
def run_id(api: httpx.Client, settings: Settings, test_mode: None) -> str:
    repository_id = create_repository(
        api, create_project(api), talking_origin(settings, HELD, QUICK)
    )
    clone_check(api, repository_id)
    name = f"e2e-cancel-{uuid4().hex}"
    stored = api.post(
        f"{TEMPLATES}/{name}/versions", json={"yaml": TEMPLATE.replace("@NAME@", name)}
    )
    assert stored.status_code == HTTP_CREATED, stored.text
    payload = run_payload(
        name, repository_id, project_id=project_id_of(api, repository_id), harness="fake"
    )
    response = api.post(RUNS, json=payload)
    assert response.status_code == HTTP_CREATED, response.text
    return str(response.json()["run"]["id"])


def test_a_cancel_during_an_agent_attempt_survives_the_attempts_spend_write(
    api: httpx.Client, sessions: Any, run_id: str
) -> None:
    wait_for(
        lambda: attempt_status(sessions, run_id),
        lambda found: found == ("running", True, False),
        f"run {run_id}'s build attempt running with its process group recorded",
    )

    cancelled = api.post(
        f"{RUNS}/{run_id}/signals", json={"kind": "cancel"}, timeout=SIGNAL_TIMEOUT_SECONDS
    )
    assert cancelled.status_code == HTTP_OK, cancelled.text
    wait_for(
        lambda: attempt_status(sessions, run_id),
        lambda found: found[2],
        f"run {run_id}'s build attempt ending after the cancel",
    )
    spend_deadline = time.monotonic() + SPEND_WRITE_SECONDS
    while not attempt_end_reads(api, run_id) and time.monotonic() < spend_deadline:
        time.sleep(POLL_INTERVAL_SECONDS)
    assert attempt_end_reads(api, run_id), (
        f"run {run_id}: the walker never stored the build attempt's spend (no `attempt_end` "
        "gateway read), so this run did not exercise the write issue #143 is about, for "
        "example because the cancel's worktree removal ended the tail first"
    )

    deadline = time.monotonic() + OBSERVATION_SECONDS
    while time.monotonic() < deadline:
        run = run_of(sessions, run_id)
        assert run.status == "cancelled", run
        assert run.ended_at is not None, run
        assert detail_of(api, run_id)["run"]["status"] == "cancelled"
        assert working_for(api, run_id) == []
        time.sleep(POLL_INTERVAL_SECONDS)
