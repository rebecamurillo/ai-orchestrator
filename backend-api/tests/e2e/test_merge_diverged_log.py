"""A `git.merge` row on an attached branch left diverged by its catch-up says so in its log
(issue #126, Operator decision 2027-01-01), against the running stack and real git.

The Run attaches a shared branch of a fresh bare origin. Its `shell` row commits a file in
the worktree and pushes a different commit to the origin's branch from a side clone, so the
branch is diverged when `git.merge` catches up. The row stays `done`; its log names the
branch and says "diverged". The template is this module's own (hard rule 6).
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any
from uuid import uuid4

import httpx
import pytest

from orchestrator.infrastructure.settings import Settings
from tests.e2e.test_attach_catch_up import FILE_SCHEME, PUSH_FILE, finished
from tests.e2e.test_clone_check import Fixtures, manifest_stating
from tests.e2e.test_conversation_stop import row
from tests.e2e.test_initiatives import in_stack
from tests.e2e.test_run_creation import (
    RUNS,
    TEMPLATES,
    clone_check,
    create_project,
    create_repository,
    run_payload,
)
from tests.e2e.test_signals import wait_for

HTTP_CREATED = 201
HTTP_OK = 200
DONE = "done"
#: The statuses that hold no slot.
ENDED = {DONE, "failed", "cancelled"}

TEMPLATE = (
    "name: {name}\nversion: 1\ndescription: e2e merge on a diverged branch\n"
    "inputs:\n"
    "  project:     {{ type: project,    required: true }}\n"
    "  repository:  {{ type: repository, required: true }}\n"
    "  base_branch: {{ type: string,     required: true }}\n"
    "steps:\n"
    "  - id: checkout\n"
    "    uses: git.worktree\n"
    "    with: {{ base: '{{{{base_branch}}}}', branch: '{branch}', mode: attach }}\n"
    "    gate: deterministic\n"
    "  - id: diverge\n"
    "    uses: shell\n"
    "    with: {{ command: 'sh {script}' }}\n"
    "    gate: deterministic\n"
    "  - id: merge\n"
    "    uses: git.merge\n"
    "    with: {{ from: '{source}' }}\n"
    "    gate: deterministic\n"
)

#: Run in the worktree by the `shell` row: `$ORIGIN` and `$BRANCH` are written in.
DIVERGE = """set -e
echo local > local.txt
git add local.txt
git -c user.email=e2e@example.invalid -c user.name=e2e commit --quiet --message local
side="$(mktemp -d)"
git clone --quiet --branch "{branch}" "{origin}" "$side"
cd "$side"
echo landed > landed.txt
git add landed.txt
git -c user.email=e2e@example.invalid -c user.name=e2e commit --quiet --message landed
git push --quiet origin "HEAD:{branch}"
rm -rf "$side"
"""

#: Write `$2` to the file `$1`, where the backend reads it.
WRITE_FILE = 'printf "%s" "$2" > "$1"'


@pytest.fixture(scope="module")
def settings(stack: str) -> Settings:
    return Settings()


@pytest.fixture(scope="module")
def api(stack: str, bearer: dict[str, str]) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=10.0) as client:
        yield client


def log_lines(api: httpx.Client, run_id: str, step: dict[str, Any]) -> list[str]:
    drawer = api.get(f"{RUNS}/{run_id}/steps/{step['seq']}/attempts/0/drawer")
    assert drawer.status_code == HTTP_OK, drawer.text
    attempt_id = drawer.json()["log"]["attempt_id"]
    page = api.get(f"{RUNS}/{run_id}/attempts/{attempt_id}/log")
    assert page.status_code == HTTP_OK, page.text
    lines: list[str] = page.json()["lines"]
    return lines


def release(api: httpx.Client, run_id: str) -> None:
    """Cancel the Run if it parked or is still walking, and see it ended.

    A parked Run holds one of `MAX_ACTIVE_RUNS`'s slots (AD-12): left alive after a failure
    here, it leaves every later module's Run queued. A Run that already ended refuses the
    signal, and the wait returns at once.
    """
    api.post(f"{RUNS}/{run_id}/signals", json={"kind": "cancel", "payload": {"confirm": True}})
    wait_for(api, run_id, ENDED)


def test_a_merge_on_a_branch_left_diverged_logs_it_and_stays_done(
    api: httpx.Client, settings: Settings
) -> None:
    """Issue #126: the log said nothing, and the Operator first heard of it at `git.push`."""
    project_id = create_project(api)
    url = Fixtures(settings.work_dir).make(manifest_stating(settings.bmad_version))
    origin = url.removeprefix(FILE_SCHEME)
    branch = f"e2e-shared-{uuid4().hex[:8]}"
    source = f"e2e-from-{uuid4().hex[:8]}"
    in_stack(PUSH_FILE, origin, branch, "seeded.txt")
    in_stack(PUSH_FILE, origin, source, "source.txt")
    script = f"{origin}.diverge.sh"
    in_stack(WRITE_FILE, script, DIVERGE.format(branch=branch, origin=url))
    repository_id = create_repository(api, project_id, url)
    clone_check(api, repository_id)

    name = f"e2e-merge-diverged-{uuid4().hex}"
    text = TEMPLATE.format(name=name, branch=branch, script=script, source=source)
    saved = api.post(f"{TEMPLATES}/{name}/versions", json={"yaml": text})
    assert saved.status_code == HTTP_CREATED, saved.text
    created = api.post(RUNS, json=run_payload(name, repository_id, project_id=project_id))
    assert created.status_code == HTTP_CREATED, created.text
    run_id = str(created.json()["run"]["id"])
    try:
        detail = finished(api, run_id)
    finally:
        release(api, run_id)

    merge = row(detail, "merge")
    assert merge["status"] == DONE, detail
    line = f"diverged: not fast-forwarded to origin/{branch}, left as it is"
    assert line in log_lines(api, run_id, merge), detail
