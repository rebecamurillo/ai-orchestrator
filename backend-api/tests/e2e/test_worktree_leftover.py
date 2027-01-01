"""A `git.worktree` row keeps an ended Run's leftover in a `wip:` commit and reuses the
worktree (issue #142, AD-14 as amended by the Operator on 2027-01-01), against the running
stack and real git.

Two Runs attach the same branch of a fresh bare origin. The first writes an untracked file
and then fails on its next `shell` row, so its worktree is kept dirty. The second Run's
`git.worktree` row used to park `worktree dirty`; it now commits the leftover, reuses the
worktree and the Run ends `done`. The template is this module's own (hard rule 6); every
repository is a fresh origin.
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any
from uuid import uuid4

import httpx
import pytest

from orchestrator.infrastructure.settings import Settings
from tests.e2e.test_attach_catch_up import PUSH_FILE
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
FAILED = "failed"
TERMINAL = {DONE, FAILED, "cancelled", "needs_you"}
LEFTOVER_REUSED = "reused worktree · leftover committed"
WIP_PREFIX = "wip:"
FILE_SCHEME = "file://"

SEEDED = "seeded.txt"
LEFTOVER = "leftover.txt"

TEMPLATE = (
    "name: {name}\nversion: 1\ndescription: e2e worktree leftover\n"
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
    "    uses: shell\n"
    "    with: {{ command: '{write}' }}\n"
    "    gate: deterministic\n"
    "  - id: end\n"
    "    uses: shell\n"
    "    with: {{ command: '{end}' }}\n"
    "    on_fail: fail\n"
    "    gate: deterministic\n"
)

#: The subject of the newest commit on the worktree `$1`.
LAST_SUBJECT = 'git -C "$1" log -1 --format=%s'
#: The paths the newest commit on the worktree `$1` touched, one per line.
LAST_FILES = 'git -C "$1" show --name-only --format= HEAD'


@pytest.fixture(scope="module")
def settings(stack: str) -> Settings:
    return Settings()


@pytest.fixture(scope="module")
def api(stack: str, bearer: dict[str, str]) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=10.0) as client:
        yield client


def start_run(api: httpx.Client, project_id: str, repository_id: str, commands: Commands) -> str:
    name = f"e2e-worktree-leftover-{uuid4().hex}"
    text = TEMPLATE.format(
        name=name, branch=commands.branch, write=commands.write, end=commands.end
    )
    saved = api.post(f"{TEMPLATES}/{name}/versions", json={"yaml": text})
    assert saved.status_code == HTTP_CREATED, saved.text
    response = api.post(RUNS, json=run_payload(name, repository_id, project_id=project_id))
    assert response.status_code == HTTP_CREATED, response.text
    return str(response.json()["run"]["id"])


@dataclass(frozen=True)
class Commands:
    """What one Run's template is filled with: its branch and its two `shell` commands."""

    branch: str
    write: str
    end: str


def finished(api: httpx.Client, run_id: str) -> dict[str, Any]:
    wait_for(api, run_id, TERMINAL)
    return detail_of(api, run_id)


def test_a_leftover_an_ended_run_kept_is_committed_and_the_next_run_reuses_the_worktree(
    api: httpx.Client, settings: Settings
) -> None:
    """Issue #142: the second Run used to park `worktree dirty` at its `git.worktree` row."""
    project_id = create_project(api)
    url = Fixtures(settings.work_dir).make(manifest_stating(settings.bmad_version))
    origin = url.removeprefix(FILE_SCHEME)
    branch = f"e2e-leftover-{uuid4().hex[:8]}"
    in_stack(PUSH_FILE, origin, branch, SEEDED)
    repository_id = create_repository(api, project_id, url)
    clone_check(api, repository_id)

    first = finished(
        api,
        start_run(
            api, project_id, repository_id, Commands(branch, f"echo left > {LEFTOVER}", "exit 1")
        ),
    )
    assert first["run"]["status"] == FAILED, first
    second = finished(
        api,
        start_run(api, project_id, repository_id, Commands(branch, f"test -f {LEFTOVER}", "true")),
    )

    assert row(second, "checkout")["reason"].startswith(LEFTOVER_REUSED), second
    assert second["run"]["status"] == DONE, second
    worktree = second["run"]["worktree_path"]
    assert in_stack(LAST_SUBJECT, worktree).strip().startswith(WIP_PREFIX), second
    assert LEFTOVER in in_stack(LAST_FILES, worktree).splitlines(), second
