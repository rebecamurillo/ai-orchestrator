"""A Run's Project variable values never come back in clear from its logs (issue #157; AD-34,
AD-5, hard rule 5), against the running stack.

The unit suite proves the reader on files in a temporary folder. Only the running stack proves
the wiring: a value stored encrypted through `POST /projects`, decrypted by the real resolver
the API providers build, and removed from a log the real walker wrote under `logs/{run_id}/`.

The shell row prints the literal value, so the test does not depend on how a shell row's
environment is built. The template is this module's own, posted under a fresh name (hard
rule 6).
"""

from __future__ import annotations

import time
from collections.abc import Iterator
from typing import Any
from uuid import uuid4

import httpx
import pytest

from orchestrator.infrastructure.settings import Settings
from tests.e2e.test_clone_check import Fixtures, manifest_stating
from tests.e2e.test_run_creation import (
    PROJECTS,
    RUNS,
    TEMPLATES,
    clone_check,
    create_repository,
    run_payload,
)

HTTP_OK = 200
HTTP_CREATED = 201
TIMEOUT_SECONDS = 10.0
WALK_TIMEOUT_SECONDS = 60.0
POLL_INTERVAL_SECONDS = 0.5
#: A Run in one of these holds no slot; `needs_you` does, and is cancelled before the test
#: fails.
ENDED = {"done", "failed", "cancelled"}
STOPPED = {*ENDED, "needs_you"}
REDACTION = "***"
STEP = "leak"

SHELL_TEMPLATE = (
    "name: {name}\nversion: 1\ndescription: e2e project value redaction\n"
    "inputs:\n"
    "  project:     {{ type: project,    required: true }}\n"
    "  repository:  {{ type: repository, required: true }}\n"
    "  base_branch: {{ type: string,     required: true }}\n"
    "steps:\n"
    "  - id: {step}\n"
    "    uses: shell\n"
    "    with: {{ command: 'echo token={value}' }}\n"
    "    gate: deterministic\n"
)


@pytest.fixture(scope="module")
def settings(stack: str) -> Settings:
    return Settings()


@pytest.fixture(scope="module")
def api(stack: str, bearer: dict[str, str]) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=TIMEOUT_SECONDS) as client:
        yield client


@pytest.fixture(scope="module")
def fixtures(settings: Settings) -> Fixtures:
    return Fixtures(settings.work_dir)


@pytest.fixture(scope="module")
def value() -> str:
    return f"e2e-redact-{uuid4().hex}"


def a_repository(
    api: httpx.Client, fixtures: Fixtures, settings: Settings, env_vars: list[dict[str, str]]
) -> tuple[str, str]:
    project = api.post(PROJECTS, json={"name": f"e2e redaction {uuid4()}", "env_vars": env_vars})
    assert project.status_code == HTTP_CREATED, project.text
    project_id = str(project.json()["id"])
    url = fixtures.make(manifest_stating(settings.bmad_version))
    repository_id = create_repository(api, project_id, url)
    clone_check(api, repository_id)
    return project_id, repository_id


def walked_run(api: httpx.Client, project_id: str, repository_id: str, value: str) -> str:
    name = f"e2e-redaction-{uuid4().hex}"
    saved = api.post(
        f"{TEMPLATES}/{name}/versions",
        json={"yaml": SHELL_TEMPLATE.format(name=name, step=STEP, value=value)},
    )
    assert saved.status_code == HTTP_CREATED, saved.text
    created = api.post(RUNS, json=run_payload(name, repository_id, project_id=project_id))
    assert created.status_code == HTTP_CREATED, created.text
    run_id = str(created.json()["run"]["id"])
    status, why = "queued", ""
    try:
        status = walk(api, run_id)
        why = api.get(f"{RUNS}/{run_id}/detail").text
    finally:
        if status not in ENDED:
            stop(api, run_id)
    assert status == "done", f"run {run_id} is {status} after the walk: {why}"
    return run_id


def status_of(api: httpx.Client, run_id: str) -> str:
    response = api.get(f"{RUNS}/{run_id}")
    assert response.status_code == HTTP_OK, response.text
    return str(response.json()["status"])


def walk(api: httpx.Client, run_id: str) -> str:
    """The Run's status once it ended or parked, or as it stands when the deadline passed."""
    deadline = time.monotonic() + WALK_TIMEOUT_SECONDS
    status = status_of(api, run_id)
    while status not in STOPPED and time.monotonic() < deadline:
        time.sleep(POLL_INTERVAL_SECONDS)
        status = status_of(api, run_id)
    return status


def stop(api: httpx.Client, run_id: str) -> None:
    """Cancel a Run that did not end by itself, and wait until it has ended. A parked Run
    holds one of the stack's `MAX_ACTIVE_RUNS` slots (2 in CI), so a Run left behind here
    starves every module after this one."""
    api.post(f"{RUNS}/{run_id}/signals", json={"kind": "cancel", "payload": {"confirm": True}})
    deadline = time.monotonic() + WALK_TIMEOUT_SECONDS
    while status_of(api, run_id) not in ENDED:
        if time.monotonic() >= deadline:
            pytest.fail(f"run {run_id} was not cancelled within {WALK_TIMEOUT_SECONDS:.0f}s")
        time.sleep(POLL_INTERVAL_SECONDS)


def reads(api: httpx.Client, run_id: str) -> dict[str, Any]:
    """The three forms a log leaves the API in: the detail tail, the page and the download."""
    detail = api.get(f"{RUNS}/{run_id}/detail")
    assert detail.status_code == HTTP_OK, detail.text
    row = next(s for s in detail.json()["steps"] if str(s["path"]).split("/")[-1] == STEP)
    graph = api.get(f"{RUNS}/{run_id}/graph")
    assert graph.status_code == HTTP_OK, graph.text
    seq = next(n["seq"] for n in graph.json()["nodes"] if n["id"] == row["path"])
    drawer = api.get(f"{RUNS}/{run_id}/steps/{seq}/attempts/0/drawer")
    assert drawer.status_code == HTTP_OK, drawer.text
    attempt_id = drawer.json()["log"]["attempt_id"]
    page = api.get(f"{RUNS}/{run_id}/attempts/{attempt_id}/log")
    assert page.status_code == HTTP_OK, page.text
    download = api.get(f"{RUNS}/{run_id}/attempts/{attempt_id}/log", params={"download": "true"})
    assert download.status_code == HTTP_OK, download.text
    return {
        "tail": list(row["latest"]["log_tail"]),
        "page": list(page.json()["lines"]),
        "download": download.text,
    }


def test_a_project_value_a_run_prints_is_redacted_on_every_read(
    api: httpx.Client, fixtures: Fixtures, settings: Settings, value: str
) -> None:
    project_id, repository_id = a_repository(
        api, fixtures, settings, [{"name": "E2E_REDACT", "value": value}]
    )
    found = reads(api, walked_run(api, project_id, repository_id, value))

    assert f"token={REDACTION}" in found["tail"]
    assert f"token={REDACTION}" in found["page"]
    assert f"token={REDACTION}" in found["download"]
    assert value not in "\n".join([*found["tail"], *found["page"], found["download"]])


def test_another_projects_run_printing_the_same_text_reads_it_in_clear(
    api: httpx.Client, fixtures: Fixtures, settings: Settings, value: str
) -> None:
    project_id, repository_id = a_repository(api, fixtures, settings, [])
    found = reads(api, walked_run(api, project_id, repository_id, value))

    assert f"token={value}" in found["tail"]
    assert f"token={value}" in found["page"]
    assert f"token={value}" in found["download"]
