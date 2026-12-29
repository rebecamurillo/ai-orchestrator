"""A `git.worktree` attach row puts the declared branch at its origin head (issue #5, AD-7),
against the running stack and real git.

Two Runs attach the same branch of a fresh bare origin. The first ends `done` and its
worktree is kept (`WORKTREE_RETENTION_DAYS`); a commit is then pushed to the branch from
outside. The second Run reuses that worktree, and its `shell` row reads the pushed file — so
it is green only when the attach row brought the reused worktree up to `origin/{branch}`.
The template is this module's own (hard rule 6); every repository is a fresh origin.
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any
from uuid import uuid4

import httpx
import pytest

from orchestrator.infrastructure.settings import Settings
from tests.e2e.test_clone_check import Fixtures, manifest_stating
from tests.e2e.test_conversation_stop import detail_of, row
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

DONE = "done"
TERMINAL = {DONE, "failed", "cancelled", "needs_you"}
REUSED = "reused worktree"
FILE_SCHEME = "file://"

SEEDED = "seeded.txt"
PUSHED = "pushed.txt"

TEMPLATE = (
    "name: {name}\nversion: 1\ndescription: e2e attach catch-up\n"
    "inputs:\n"
    "  project:     {{ type: project,    required: true }}\n"
    "  repository:  {{ type: repository, required: true }}\n"
    "  base_branch: {{ type: string,     required: true }}\n"
    "steps:\n"
    "  - id: checkout\n"
    "    uses: git.worktree\n"
    "    with: {{ base: '{{{{base_branch}}}}', branch: '{branch}', mode: attach }}\n"
    "    gate: deterministic\n"
    "  - id: read\n"
    "    uses: shell\n"
    "    with: {{ command: 'test -f {file}' }}\n"
    "    gate: deterministic\n"
)

#: Commit one file onto `$2` of the bare origin `$1`, creating the branch from `main` when the
#: origin does not hold it yet: `$3` is the file's name.
PUSH_FILE = """
set -e
origin="$1"; branch="$2"; file="$3"
seed="$(mktemp -d)"
trap 'rm -rf "$seed"' EXIT
git clone --quiet "$origin" "$seed"
cd "$seed"
git config user.email e2e@example.invalid
git config user.name e2e
git switch --quiet "$branch" 2>/dev/null || git switch --quiet -c "$branch"
echo "$file" > "$file"
git add "$file"
git commit --quiet --message "e2e: $file"
git push --quiet origin "HEAD:$branch"
"""


@pytest.fixture(scope="module")
def settings(stack: str) -> Settings:
    return Settings()


@pytest.fixture(scope="module")
def api(stack: str, bearer: dict[str, str]) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=10.0) as client:
        yield client


def start_run(
    api: httpx.Client, project_id: str, repository_id: str, branch: str, file: str
) -> str:
    name = f"e2e-attach-catch-up-{uuid4().hex}"
    text = TEMPLATE.format(name=name, branch=branch, file=file)
    saved = api.post(f"{TEMPLATES}/{name}/versions", json={"yaml": text})
    assert saved.status_code == HTTP_CREATED, saved.text
    response = api.post(RUNS, json=run_payload(name, repository_id, project_id=project_id))
    assert response.status_code == HTTP_CREATED, response.text
    return str(response.json()["run"]["id"])


def finished(api: httpx.Client, run_id: str) -> dict[str, Any]:
    wait_for(api, run_id, TERMINAL)
    return detail_of(api, run_id)


def test_a_reused_attach_worktree_reads_what_was_pushed_to_its_branch_since(
    api: httpx.Client, settings: Settings
) -> None:
    """Issue #5: the second Run used to work on the head the first one left behind."""
    project_id = create_project(api)
    url = Fixtures(settings.work_dir).make(manifest_stating(settings.bmad_version))
    origin = url.removeprefix(FILE_SCHEME)
    branch = f"e2e-attach-{uuid4().hex[:8]}"
    in_stack(PUSH_FILE, origin, branch, SEEDED)
    repository_id = create_repository(api, project_id, url)
    clone_check(api, repository_id)

    first = finished(api, start_run(api, project_id, repository_id, branch, SEEDED))
    assert first["run"]["status"] == DONE, first
    in_stack(PUSH_FILE, origin, branch, PUSHED)
    second = finished(api, start_run(api, project_id, repository_id, branch, PUSHED))

    assert row(second, "checkout")["reason"] == REUSED, second
    assert row(second, "read")["status"] == DONE, second
    assert second["run"]["status"] == DONE, second
