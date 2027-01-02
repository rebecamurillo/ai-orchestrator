"""The branch's last commit removes the working folder; its parent still holds it (issue #128,
AD-14), against the running stack and real git.

A Run of this module's own Template (hard rule 6) writes `notes/`, commits and pushes it, then
deletes the folder, commits the deletion and pushes again — the tail of the issue templates,
without `pr.open` and `pr.merge`, which need GitHub (the disposable stack has none; the unit
driver `tests/unit/test_issue_folder_removal_rows.py` covers them). The bare origin is then
read where the backend sees the work volume.
"""

from __future__ import annotations

from collections.abc import Iterator
from uuid import uuid4

import httpx
import pytest

from orchestrator.infrastructure.settings import Settings
from tests.e2e.test_attach_catch_up import PUSH_FILE
from tests.e2e.test_clone_check import Fixtures, manifest_stating
from tests.e2e.test_conversation_stop import detail_of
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
TERMINAL = {"done", "failed", "cancelled", "needs_you"}
FILE_SCHEME = "file://"
SEEDED = "seeded.txt"
FILES = ("notes/PR.md", "notes/issue.md")
REMOVAL = "chore: remove the working folder of issue #7 (orchestrator)"

TEMPLATE = (
    "name: {name}\nversion: 1\ndescription: e2e working folder removal\n"
    "inputs:\n"
    "  project:     {{ type: project,    required: true }}\n"
    "  repository:  {{ type: repository, required: true }}\n"
    "  base_branch: {{ type: string,     required: true }}\n"
    "steps:\n"
    "  - id: checkout\n"
    "    uses: git.worktree\n"
    "    with: {{ base: '{{{{base_branch}}}}', branch: '{branch}', mode: attach }}\n"
    "    gate: deterministic\n"
    "  - id: write\n"
    "    run: 'mkdir -p notes && echo \"# Fix\" > notes/PR.md && echo issue > notes/issue.md'\n"
    "    timeout_min: 5\n"
    "    gate: deterministic\n"
    "  - id: commit-notes\n"
    "    uses: git.commit\n"
    "    with: {{ message: 'docs: pull request text for issue #7 (orchestrator)' }}\n"
    "    gate: deterministic\n"
    "  - id: push\n"
    "    uses: git.push\n"
    "    with: {{ branch: '{branch}' }}\n"
    "    retry: {{ max: 1, sync_first: true }}\n"
    "    gate: deterministic\n"
    "  - id: remove-folder\n"
    "    run: \"rm -rf -- 'notes'\"\n"
    "    timeout_min: 5\n"
    "    gate: deterministic\n"
    "  - id: commit-removal\n"
    "    uses: git.commit\n"
    "    with: {{ message: '{removal}' }}\n"
    "    gate: deterministic\n"
    "  - id: push-removal\n"
    "    uses: git.push\n"
    "    with: {{ branch: '{branch}' }}\n"
    "    retry: {{ max: 1, sync_first: true }}\n"
    "    gate: deterministic\n"
)

#: Read the bare origin `$1`: `$2` is the git command's arguments, one word each.
READ_ORIGIN = 'origin="$1"; shift; git --git-dir="$origin" "$@"'


@pytest.fixture(scope="module")
def settings(stack: str) -> Settings:
    return Settings()


@pytest.fixture(scope="module")
def api(stack: str, bearer: dict[str, str]) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=10.0) as client:
        yield client


def test_the_branch_head_holds_no_working_folder_and_its_parent_does(
    api: httpx.Client, settings: Settings
) -> None:
    project_id = create_project(api)
    url = Fixtures(settings.work_dir).make(manifest_stating(settings.bmad_version))
    origin = url.removeprefix(FILE_SCHEME)
    branch = f"e2e-folder-removal-{uuid4().hex[:8]}"
    in_stack(PUSH_FILE, origin, branch, SEEDED)
    repository_id = create_repository(api, project_id, url)
    clone_check(api, repository_id)
    name = f"e2e-folder-removal-{uuid4().hex}"
    text = TEMPLATE.format(name=name, branch=branch, removal=REMOVAL)
    saved = api.post(f"{TEMPLATES}/{name}/versions", json={"yaml": text})
    assert saved.status_code == HTTP_CREATED, saved.text
    response = api.post(RUNS, json=run_payload(name, repository_id, project_id=project_id))
    assert response.status_code == HTTP_CREATED, response.text
    run_id = str(response.json()["run"]["id"])

    wait_for(api, run_id, TERMINAL)
    detail = detail_of(api, run_id)

    assert detail["run"]["status"] == "done", detail
    head = in_stack(READ_ORIGIN, origin, "ls-tree", "-r", "--name-only", branch).split()
    assert not [path for path in head if path.startswith("notes/")], head
    assert SEEDED in head
    subject = in_stack(READ_ORIGIN, origin, "log", "-1", "--format=%s", branch).strip()
    assert subject == REMOVAL
    parent = in_stack(READ_ORIGIN, origin, "ls-tree", "-r", "--name-only", f"{branch}~1").split()
    assert set(FILES) <= set(parent), parent
