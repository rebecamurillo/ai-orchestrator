"""A `shell` row runs with its Project's variables, read back from its row log (issue #40,
Operator decision 2027-01-01).

The unit suite proves that `ShellExecutor` hands `command_env(project.env_vars)` to the
`ProcessRunner` port. What only the running stack settles is the whole path: a variable saved
through `POST /projects` is encrypted, read back and decrypted by the walker for the Run, and
reaches the real process the real runner starts, while a name `command_env` drops does not.

The Template is this module's own, posted under a fresh name (hard rule 6: no shipped template
is read).

The log read back redacts the values of the Run's Project variables (issue #157), so the row
cannot show the value itself. It prints the value's length, which proves the process held it,
and the value, which must come back as the redaction marker: only the exact value is matched.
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
WALK_TIMEOUT_SECONDS = 120.0
POLL_INTERVAL_SECONDS = 0.5
TERMINAL = frozenset({"done", "failed", "cancelled"})

ROW = "print-env"
VISIBLE_NAME = "E2E_SHELL_VAR"
VISIBLE_VALUE = "e2e-shell-env-4f2a"
#: Saved on the Project, dropped by `command_env` (`OTEL_LOG_` prefix) before the process starts.
FILTERED_NAME = "OTEL_LOG_E2E_SHELL"
FILTERED_VALUE = "dropped-before-start"
#: What the log reader writes in place of a Project value.
REDACTED = "***"

#: The row's command, filled into the Template as a value so its braces stay the shell's.
COMMAND = (
    f'echo "length=${{#{VISIBLE_NAME}}}"; echo "printed=${VISIBLE_NAME}"; '
    f'echo "filtered=${{{FILTERED_NAME}:-unset}}"'
)

SHELL_TEMPLATE = (
    "name: {name}\nversion: 1\ndescription: e2e shell row with the Project env\n"
    "inputs:\n"
    "  project:     {{ type: project,    required: true }}\n"
    "  repository:  {{ type: repository, required: true }}\n"
    "  base_branch: {{ type: string,     required: true }}\n"
    "steps:\n"
    f"  - id: {ROW}\n"
    "    uses: shell\n"
    "    with:\n"
    "      command: '{command}'\n"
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
def walked(api: httpx.Client, settings: Settings) -> dict[str, Any]:
    """A Project holding both variables, its Run of the shell Template, walked to the end."""
    project = api.post(
        PROJECTS,
        json={
            "name": f"e2e shell env {uuid4()}",
            "env_vars": [
                {"name": VISIBLE_NAME, "value": VISIBLE_VALUE},
                {"name": FILTERED_NAME, "value": FILTERED_VALUE},
            ],
        },
    )
    assert project.status_code == HTTP_CREATED, project.text
    project_id = str(project.json()["id"])
    url = Fixtures(settings.work_dir).make(manifest_stating(settings.bmad_version))
    repository_id = create_repository(api, project_id, url)
    clone_check(api, repository_id)

    name = f"e2e-shell-env-{uuid4().hex}"
    saved = api.post(
        f"{TEMPLATES}/{name}/versions",
        json={"yaml": SHELL_TEMPLATE.format(name=name, command=COMMAND)},
    )
    assert saved.status_code == HTTP_CREATED, saved.text
    created = api.post(RUNS, json=run_payload(name, repository_id, project_id=project_id))
    assert created.status_code == HTTP_CREATED, created.text
    run_id = str(created.json()["run"]["id"])

    deadline = time.monotonic() + WALK_TIMEOUT_SECONDS
    detail = api.get(f"{RUNS}/{run_id}/detail").json()
    while detail["run"]["status"] not in TERMINAL and time.monotonic() < deadline:
        time.sleep(POLL_INTERVAL_SECONDS)
        detail = api.get(f"{RUNS}/{run_id}/detail").json()
    if detail["run"]["status"] not in TERMINAL:
        # a Run still waiting here would hold its place in the queue for the tests that follow
        api.post(f"{RUNS}/{run_id}/signals", json={"kind": "cancel", "payload": {"confirm": True}})
    assert detail["run"]["status"] == "done", detail

    graph = api.get(f"{RUNS}/{run_id}/graph")
    assert graph.status_code == HTTP_OK, graph.text
    seq = next(node["seq"] for node in graph.json()["nodes"] if node["id"] == ROW)
    drawer = api.get(f"{RUNS}/{run_id}/steps/{seq}/attempts/0/drawer")
    assert drawer.status_code == HTTP_OK, drawer.text
    attempt_id = drawer.json()["log"]["attempt_id"]
    page = api.get(f"{RUNS}/{run_id}/attempts/{attempt_id}/log")
    assert page.status_code == HTTP_OK, page.text
    body: dict[str, Any] = page.json()
    return body


def test_a_shell_row_sees_its_projects_variable(walked: dict[str, Any]) -> None:
    assert f"length={len(VISIBLE_VALUE)}" in walked["lines"], walked["lines"]


def test_the_value_a_shell_row_prints_is_redacted_in_its_log(walked: dict[str, Any]) -> None:
    """The marker stands where the row printed the value, so the process held exactly it."""
    assert f"printed={REDACTED}" in walked["lines"], walked["lines"]
    assert not any(VISIBLE_VALUE in line for line in walked["lines"]), walked["lines"]


def test_a_shell_row_never_sees_a_name_command_env_drops(walked: dict[str, Any]) -> None:
    """An unset name prints `unset`; had the process held the value, the line would read the
    redaction marker instead."""
    assert "filtered=unset" in walked["lines"], walked["lines"]
