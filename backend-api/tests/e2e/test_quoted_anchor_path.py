"""An `AGENTS.md` in a folder whose name holds a space stops the Run, end to end (issue #130,
2026-12-31; spine AD-17, hard rule 1).

Git C-quotes such a path in `git status --porcelain` (`"my dir/AGENTS.md"`) whatever
`core.quotePath` says; read with its quotes on, its basename is `AGENTS.md"` and matches no
anchor. The repository is this module's own: one story whose scripted agent writes
`my dir/AGENTS.md` and leaves it uncommitted. The stop this module observes is the agent
row's tail, which reads the uncommitted tree through `protected_paths.uncommitted`; the Run
parks there, before any `git.commit` row runs, so the commit guard's own reading is not what
is exercised here (the unit suites cover it). The Run has to reach `needs_you` parked
`protected_path`, its hit list naming the file unquoted.

The workflow is the suite's own fixture pair (`tests/e2e/helpers/templates.py`), never a
shipped Template (hard rule 6). Needs `ORCH_TEST_MODE=1` on the stack, as every scripted-harness
suite does; the Run is cancelled at the end so it holds no slot (AD-12).
"""

from __future__ import annotations

import os
from collections.abc import Iterator
from typing import Any
from uuid import uuid4

import httpx
import pytest

from orchestrator.infrastructure.settings import Settings
from tests.e2e.helpers.gates_fixture import GatesFixture
from tests.e2e.helpers.templates import save_epic_pair
from tests.e2e.test_answer_signal import poll_until
from tests.e2e.test_run_creation import PROJECTS, RUNS, clone_check, create_project

HTTP_OK = 200
HTTP_CREATED = 201
TIMEOUT_SECONDS = 10.0

SPEC_FOLDER = "specs/quoted"
QUALITY_GATE = "sh check.sh"
ANCHOR = "my dir/AGENTS.md"

#: One bare origin holding the fixture on `main`: `$1` the directory, `$2` the repository
#: name, `$3` the `BMAD_VERSION` the manifest states (AD-16). The story's scenario writes the
#: anchor into a spaced folder and leaves it uncommitted.
MAKE_QUOTED_ORIGIN = """
set -e
dir="$1"; name="$2"; version="$3"
mkdir -p "$dir"
rm -rf "$dir/$name.git" "$dir/$name.seed"
git init --quiet --bare --initial-branch=main "$dir/$name.git"
mkdir -p "$dir/$name.seed"
cd "$dir/$name.seed"
mkdir -p _bmad/_config specs/quoted .fake-harness/1
printf 'installation:\\n  version: %s\\n  installDate: 2026-12-31\\nmodules: []\\n' \\
  "$version" > _bmad/_config/manifest.yaml
printf '#!/bin/sh\\nexit 0\\n' > check.sh
cat > specs/quoted/SPEC.md <<'DOC'
---
id: SPEC-quoted-fixture
companions: []
---

# Quoted fixture

- **CAP-1** One story writes an AGENTS.md into a folder whose name holds a space.
DOC
cat > specs/quoted/stories.yaml <<'DOC'
- id: "1"
  title: Spaced anchor
  description: Write my dir/AGENTS.md.
DOC
cat > .fake-harness/default.yaml <<'DOC'
files:
  - path: specs/quoted/spec-gate-result.md
    content: |
      ---
      status: done
      ---

      # Spec gate — result
commit: true
exit_code: 0
DOC
cat > .fake-harness/1/default.yaml <<'DOC'
story_file:
  slug: spaced
  content: |
    ---
    status: done
    ---

    # Story 1

    ## Auto Run Result

    Status: done
files:
  - path: "my dir/AGENTS.md"
    content: |
      # agents
exit_code: 0
DOC
git init --quiet --initial-branch=main
git config user.email e2e@example.invalid
git config user.name e2e
git add --all
git commit --quiet --message "quoted fixture: seed"
git push --quiet "$dir/$name.git" main:main
git --git-dir="$dir/$name.git" symbolic-ref HEAD refs/heads/main
"""


class QuotedFixture(GatesFixture):
    """The gates fixture's two routes to the backend's filesystem, for this module's repo."""

    def make(self) -> str:
        name = f"quoted-{uuid4()}"
        arguments = [str(self.directory), name, self.bmad_version]
        self._either(MAKE_QUOTED_ORIGIN, arguments, arguments, "create the quoted fixture")
        return self.url(name)


@pytest.fixture(scope="module")
def api(stack: str, bearer: dict[str, str]) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=TIMEOUT_SECONDS) as client:
        yield client


@pytest.fixture(scope="module")
def fixture_repo(stack: str) -> QuotedFixture:
    version = os.environ.get("BMAD_VERSION")
    if not version:
        pytest.fail(
            "BMAD_VERSION is not set: the fixture's `_bmad/` manifest has to state the "
            "version this instance pins (`make e2e` exports it from .env.e2e)"
        )
    return QuotedFixture(Settings().work_dir, version)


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


def parked(detail: dict[str, Any]) -> bool:
    """The Run stopped `protected_path`."""
    return (
        detail["run"]["status"] == "needs_you"
        and (detail["alert"] or {}).get("park_kind") == "protected_path"
    )


@pytest.fixture(scope="module")
def stopped(api: httpx.Client, fixture_repo: QuotedFixture, test_mode: None) -> Iterator[Any]:
    """The Run walked until it parks."""
    project_id = create_project(api)
    created = api.post(
        f"{PROJECTS}/{project_id}/repositories",
        json={
            "url": fixture_repo.make(),
            "default_branch": "main",
            "quality_gate_command": QUALITY_GATE,
            "unit_test_command": QUALITY_GATE,
        },
    )
    assert created.status_code == HTTP_CREATED, created.text
    repository_id = str(created.json()["id"])
    clone_check(api, repository_id)
    template_name, _ = save_epic_pair(api, "e2e-quoted-anchor")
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
            "inputs": {"spec_folder": SPEC_FOLDER, "branch": f"epics/quoted-{uuid4().hex}"},
        },
    )
    assert started.status_code == HTTP_CREATED, started.text
    run_id = str(started.json()["run"]["id"])
    try:
        yield poll_until(api, run_id, parked, "the Run parking protected_path")
    finally:
        api.post(f"{RUNS}/{run_id}/signals", json={"kind": "cancel", "payload": {"confirm": True}})


def test_the_run_parks_naming_the_spaced_anchor_unquoted(stopped: dict[str, Any]) -> None:
    """The defect: the agent tail read the quoted porcelain path, matched no anchor, and the
    Run walked on."""
    alert = stopped["alert"]

    assert alert["park_kind"] == "protected_path"
    assert [hit["path"] for hit in alert["payload"]["hits"]] == [ANCHOR]
    assert ANCHOR in alert["reason"]
