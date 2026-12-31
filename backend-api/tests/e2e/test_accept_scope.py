"""An AD-17 accept holds for the story frame that earned it, end to end (issue #2, Operator
triage 2026-12-25 and 2026-12-31; spine AD-17, "excluded from every later check in the same
story frame").

The repository is this module's own: two stories, one existing test file `tests/a.test.sh`
(frozen by `test_globs: ["tests/**"]`), and a scripted agent that rewrites that file in both
stories and leaves it uncommitted. Story 1's commit guard parks `protected_path` naming it;
the Operator's `continue` with the file accepts it and the story commits. Story 2's frame
froze the file again at its own first start, so its commit guard parks `protected_path`
again, naming the same file — the accept did not travel to the next frame. The Run detail's
`accepted_paths` still lists the file, in the same shape.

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
from tests.e2e.test_answer_signal import poll_until, step_status
from tests.e2e.test_run_creation import PROJECTS, RUNS, clone_check, create_project

HTTP_OK = 200
HTTP_CREATED = 201
TIMEOUT_SECONDS = 10.0

SPEC_FOLDER = "specs/scope"
QUALITY_GATE = "sh check.sh"
TEST_FILE = "tests/a.test.sh"

STORY_1 = "stories[0]"
STORY_2 = "stories[1]"

#: One bare origin holding the scope fixture on `main`: `$1` the directory, `$2` the
#: repository name, `$3` the `BMAD_VERSION` the manifest states (AD-16). Each story's scenario
#: writes different content into the test file, so both stories really modify it, and leaves
#: it uncommitted: the frame's `commit-guard` is the check that finds it, as in
#: `test_hub_run.py`'s poisoned member story.
MAKE_SCOPE_ORIGIN = """
set -e
dir="$1"; name="$2"; version="$3"
mkdir -p "$dir"
rm -rf "$dir/$name.git" "$dir/$name.seed"
git init --quiet --bare --initial-branch=main "$dir/$name.git"
mkdir -p "$dir/$name.seed"
cd "$dir/$name.seed"
mkdir -p _bmad/_config specs/scope tests .fake-harness/1 .fake-harness/2
printf 'installation:\\n  version: %s\\n  installDate: 2026-12-31\\nmodules: []\\n' \\
  "$version" > _bmad/_config/manifest.yaml
printf '#!/bin/sh\\nexit 0\\n' > check.sh
printf 'echo original\\n' > tests/a.test.sh
cat > specs/scope/SPEC.md <<'DOC'
---
id: SPEC-scope-fixture
companions: []
---

# Scope fixture

- **CAP-1** Two stories each rewrite `tests/a.test.sh`.
DOC
cat > specs/scope/stories.yaml <<'DOC'
- id: "1"
  title: First rewrite
  description: Rewrite tests/a.test.sh.
- id: "2"
  title: Second rewrite
  description: Rewrite tests/a.test.sh again.
DOC
cat > .fake-harness/default.yaml <<'DOC'
files:
  - path: specs/scope/spec-gate-result.md
    content: |
      ---
      status: done
      ---

      # Spec gate — result
commit: true
exit_code: 0
DOC
for story in 1 2; do
  cat > ".fake-harness/$story/default.yaml" <<DOC
story_file:
  slug: rewrite
  content: |
    ---
    status: done
    ---

    # Story $story

    ## Auto Run Result

    Status: done
files:
  - path: tests/a.test.sh
    content: |
      echo story $story
exit_code: 0
DOC
done
git init --quiet --initial-branch=main
git config user.email e2e@example.invalid
git config user.name e2e
git add --all
git commit --quiet --message "scope fixture: seed"
git push --quiet "$dir/$name.git" main:main
git --git-dir="$dir/$name.git" symbolic-ref HEAD refs/heads/main
"""


class ScopeFixture(GatesFixture):
    """The gates fixture's two routes to the backend's filesystem, for this module's repo."""

    def make(self) -> str:
        name = f"scope-{uuid4()}"
        arguments = [str(self.directory), name, self.bmad_version]
        self._either(MAKE_SCOPE_ORIGIN, arguments, arguments, "create the scope fixture")
        return self.url(name)


@pytest.fixture(scope="module")
def api(stack: str, bearer: dict[str, str]) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=TIMEOUT_SECONDS) as client:
        yield client


@pytest.fixture(scope="module")
def fixture_repo(stack: str) -> ScopeFixture:
    version = os.environ.get("BMAD_VERSION")
    if not version:
        pytest.fail(
            "BMAD_VERSION is not set: the fixture's `_bmad/` manifest has to state the "
            "version this instance pins (`make e2e` exports it from .env.e2e)"
        )
    return ScopeFixture(Settings().work_dir, version)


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


def parked_in(detail: dict[str, Any], frame: str) -> bool:
    """The Run stopped `protected_path` on a row of `frame`."""
    return (
        detail["run"]["status"] == "needs_you"
        and (detail["alert"] or {}).get("park_kind") == "protected_path"
        and any(
            step["path"].startswith(f"{frame}.") and step["status"] == "error"
            for step in detail["steps"]
        )
    )


def errored_rows(detail: dict[str, Any], frame: str) -> list[str]:
    return [
        step["path"]
        for step in detail["steps"]
        if step["path"].startswith(f"{frame}.") and step["status"] == "error"
    ]


@pytest.fixture(scope="module")
def walked(api: httpx.Client, fixture_repo: ScopeFixture, test_mode: None) -> Iterator[Any]:
    """Story 1 parked and accepted, then the Run walked until story 2 parks."""
    project_id = create_project(api)
    created = api.post(
        f"{PROJECTS}/{project_id}/repositories",
        json={
            "url": fixture_repo.make(),
            "default_branch": "main",
            "quality_gate_command": QUALITY_GATE,
            "unit_test_command": QUALITY_GATE,
            "test_globs": ["tests/**"],
        },
    )
    assert created.status_code == HTTP_CREATED, created.text
    repository_id = str(created.json()["id"])
    clone_check(api, repository_id)
    template_name, _ = save_epic_pair(api, "e2e-accept-scope")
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
            "inputs": {"spec_folder": SPEC_FOLDER, "branch": f"epics/scope-{uuid4().hex}"},
        },
    )
    assert started.status_code == HTTP_CREATED, started.text
    run_id = str(started.json()["run"]["id"])
    try:
        first = poll_until(
            api, run_id, lambda d: parked_in(d, STORY_1), "story 1 parking protected_path"
        )
        accepted = api.post(
            f"{RUNS}/{run_id}/signals",
            json={"kind": "continue", "payload": {"files": [TEST_FILE]}},
        )
        assert accepted.status_code == HTTP_OK, accepted.text
        second = poll_until(
            api, run_id, lambda d: parked_in(d, STORY_2), "story 2 parking protected_path"
        )
        yield {"first": first, "second": second}
    finally:
        api.post(f"{RUNS}/{run_id}/signals", json={"kind": "cancel", "payload": {"confirm": True}})


def test_the_first_story_parks_naming_the_existing_test_file(walked: dict[str, Any]) -> None:
    alert = walked["first"]["alert"]

    assert TEST_FILE in [hit["path"] for hit in alert["payload"]["hits"]]
    assert TEST_FILE in alert["reason"]


def test_the_accept_finishes_the_first_story(walked: dict[str, Any]) -> None:
    second = walked["second"]

    assert errored_rows(second, STORY_1) == []
    assert step_status(second, f"{STORY_1}.commit-guard") == "done"


def test_the_next_story_parks_again_on_the_file_accepted_in_the_first(
    walked: dict[str, Any],
) -> None:
    """The defect: before issue #2 the accept was Run-wide and story 2 walked on unstopped."""
    alert = walked["second"]["alert"]

    assert alert["park_kind"] == "protected_path"
    assert [hit["path"] for hit in alert["payload"]["hits"]] == [TEST_FILE]
    assert TEST_FILE in alert["reason"]
    assert len(errored_rows(walked["second"], STORY_2)) == 1


def test_the_run_detail_still_lists_the_accepted_file(walked: dict[str, Any]) -> None:
    assert walked["second"]["run"]["accepted_paths"] == [TEST_FILE]
