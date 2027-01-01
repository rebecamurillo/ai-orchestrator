"""A step closed in an earlier round, left out of the next one, against the running stack
(issue #109, 2026-12-25).

The unit suite proves the holder rule over the shared fakes. What only the running stack
settles: the real engine closes `intake` in round 1 on `step_close`, `POST …/reopen` of
`product` starts round 2, whose walk writes `intake` as the round's skip row, and
`GET /initiatives/{id}` still reads `intake` `done` from the round-1 Run.

The hub, package and templates are this module's own (hard rule 6: no shipped template is
read): `test_initiatives`' spec with two conversation steps, and a fake harness whose every
turn writes both step files as done, so a close passes its check. Every initiative is
cancelled when its test ends.
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any
from uuid import uuid4

import httpx
import pytest

from orchestrator.infrastructure.settings import Settings
from tests.e2e.test_initiative_advance import DONE_STEP, close_intake, scenario
from tests.e2e.test_initiative_reopen import reopened
from tests.e2e.test_initiatives import (
    CONVERSATION,
    DEFAULTS,
    FIRST_MESSAGE,
    HTTP_CREATED,
    HTTP_OK,
    INITIATIVES,
    MERGE,
    PATH,
    SIGNAL_TIMEOUT_SECONDS,
    SPEC,
    TIMEOUT_SECONDS,
    detail_of,
    hub_origin,
    parked_on,
    spec_run_id,
    step_of,
)
from tests.e2e.test_run_creation import PROJECTS, clone_check, create_repository

REASON = "the product scope is too wide"
SECOND_ROUND = 2


def hub_files(package: str) -> dict[str, str]:
    rows = "".join(CONVERSATION.replace("@STEP@", step) for step in ("intake", "product"))
    turn = {"docs/intake.md": DONE_STEP, "docs/product.md": DONE_STEP}
    return {
        f"{PATH}/package.yaml": (
            f"name: {package}\nsequence:\n"
            "  - { workflow: spec, template: templates/spec.yaml }\n"
            "  - { workflow: merge, template: templates/merge.yaml }\n"
            "gate: { pass: [pass], fail: [fail], owners_key: owners }\n"
            "status_map: { final: done, blocked: waiting for her }\n"
        ),
        f"{PATH}/templates/spec.yaml": SPEC.replace("@ROWS@", rows),
        f"{PATH}/templates/merge.yaml": MERGE,
        ".fake-harness/default.yaml": scenario(turn),
        "personas/analyst.md": "The analyst.\n",
        "skills/talk/SKILL.md": "Talk the step through.\n",
    }


@pytest.fixture(scope="module")
def settings(stack: str) -> Settings:
    return Settings()


@pytest.fixture(scope="module")
def api(stack: str, bearer: dict[str, str]) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=TIMEOUT_SECONDS) as client:
        yield client


@pytest.fixture
def initiative(api: httpx.Client, settings: Settings) -> Iterator[dict[str, Any]]:
    package = f"e2e-109-{uuid4().hex[:12]}"
    project = api.post(PROJECTS, json={"name": f"e2e issue 109 {uuid4()}"})
    assert project.status_code == HTTP_CREATED, project.text
    project_id = str(project.json()["id"])
    defaults = api.put(f"{PROJECTS}/{project_id}/run-defaults", json=DEFAULTS)
    assert defaults.status_code == HTTP_OK, defaults.text
    repository_id = create_repository(api, project_id, hub_origin(settings, hub_files(package)))
    clone_check(api, repository_id)
    installed = api.put(
        f"{PROJECTS}/{project_id}/package",
        json={"repository_id": repository_id, "path": PATH, "ref": "main"},
    )
    assert installed.status_code == HTTP_OK, installed.text
    created = api.post(
        INITIATIVES,
        json={
            "project_id": project_id,
            "name": f"Issue 109 {uuid4().hex[:8]}",
            "first_message": FIRST_MESSAGE,
        },
        timeout=SIGNAL_TIMEOUT_SECONDS,
    )
    assert created.status_code == HTTP_CREATED, created.text
    body = dict(created.json())
    yield body
    api.post(f"{INITIATIVES}/{body['id']}/cancel", timeout=SIGNAL_TIMEOUT_SECONDS)


def test_a_step_closed_in_round_one_reads_done_from_round_one_after_a_reopen_of_a_later_step(
    api: httpx.Client, initiative: dict[str, Any]
) -> None:
    first = spec_run_id(initiative)
    close_intake(api, first)
    parked_on(api, first, "product")

    body = reopened(api, initiative["id"], "product", REASON)
    walked = parked_on(api, body["run_id"], "product")
    skipped = next(row for row in walked["steps"] if row["path"] == "intake")
    assert skipped["status"] == "skipped", "round 2 writes intake as the round's skip row"

    detail = detail_of(api, initiative["id"])
    assert detail["round"] == SECOND_ROUND
    intake = step_of(detail, "intake")
    assert intake["status"] == "done"
    assert intake["run_id"] == first
    assert intake["line"].startswith("closed ")
    assert " · round 1" in intake["line"]
    product = step_of(detail, "product")
    assert product["run_id"] == body["run_id"]
