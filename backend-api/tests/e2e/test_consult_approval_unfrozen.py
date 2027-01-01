"""A senior approving an existing test file the frame never froze (issue #71, Operator
decision 2027-01-01), end to end on the scripted harness.

The Repository is registered with no `test_globs` — the #97 shape — so the frame's frozen set
holds no test file at all. Story 1's agent blocks, the row's `consult {on: [blocked]}` sends
the stop to a scripted senior, and the senior's decision approves `tests/test_notify.py`, an
existing file, with a reason. The defect failed that consult closed (`approved file is not a
frozen test file`) and parked the Run `needs_you`; the approval must instead be recorded as
`senior_accept`, and the answer must resume the agent, which finishes the story. Nothing is
exempted for the file: the Run's accepted paths never list it.

**Fixtures this module owns.** The origin is the gates fixture with two files laid over it
before the seed commit, the existing test file and the senior's scenario; nothing else of the
fixture changes. The workflow is the suite's own `story.yaml` with a `consult` block added to
its `build` row, saved under a fresh name (hard rule 6: no shipped template is read).

**Why the senior's scenario is `.fake-harness/attempt-2.yaml`.** The senior's prompt carries
no `spec folder …, story id ….` sentence, so the fake harness files it under the no-story
counter, which the epic's `spec-gate` dispatch already took once. The decision path is
`.orchestrator/consult/{seq:03d}-{n}.decision.md` for the build row's seq and the consult's
attempt number; the scenario must name it before the Run exists, so the seq is a constant
here and `test_the_decision_path_the_scenario_wrote_is_the_consults` fails by name when the
plan's shape moves it.
"""

from __future__ import annotations

from collections.abc import Iterator
from typing import Any
from uuid import uuid4

import httpx
import pytest

from orchestrator.infrastructure.settings import Settings
from tests.e2e.helpers.gates_fixture import (
    MAKE_GATES_ORIGIN,
    SOURCE_HERE,
    SOURCE_IN_CONTAINER,
    GatesFixture,
)
from tests.e2e.helpers.templates import STORY, fixture_text, save_fixture, unique
from tests.e2e.test_answer_signal import (
    BUILD,
    QUALITY_GATE,
    SPEC_FOLDER,
    bmad_version,
    detail_of,
    poll_until,
    step_status,
    test_mode,
)
from tests.e2e.test_run_creation import PROJECTS, RUNS, clone_check, create_project

__all__ = ["bmad_version", "test_mode"]

HTTP_CREATED = 201
TIMEOUT_SECONDS = 10.0

#: The existing test file the senior approves: committed on `main`, never frozen.
APPROVED = "tests/test_notify.py"
REASON = "story 1 changes where the notification is posted"

#: The build row's place in the plan this module's workflow makes, and the consult's attempt
#: (the blocked dispatch is attempt 1). Asserted against the Run's own graph below.
BUILD_SEQ = 7
CONSULT_ATTEMPT = 2
DECISION = f".orchestrator/consult/{BUILD_SEQ:03d}-{CONSULT_ATTEMPT}.decision.md"

#: The row's `agent` attempts: the blocked dispatch and the resumed one that finishes the
#: story. The consult's own attempt is not one of them (AD-21).
AGENT_ATTEMPTS = 2

SENIOR_SCENARIO = f"""\
# The senior: approves the existing, unfrozen test file with a reason (issue #71).
files:
  - path: {DECISION}
    content: |
      ---
      status: answer
      approved_files: [{APPROVED}]
      reason: {REASON}
      ---

      Revise {APPROVED} to assert the project's channel.
exit_code: 0
"""

TEST_FILE = "def test_notify() -> None:\n    assert True\n"

#: The gates source with the module's own files laid over it, then `MAKE_GATES_ORIGIN` seeding
#: from that copy. One script, so both halves run on the same side of either route: `$1`
#: directory, `$2` name, `$3` BMAD version, `$4` gates source, `$5` test file, `$6` scenario.
MAKE_CONSULT_ORIGIN = (
    """
set -e
overlay="$1/$2.overlay"
rm -rf "$overlay"
mkdir -p "$1"
cp -R "$4" "$overlay"
mkdir -p "$overlay/tests" "$overlay/.fake-harness"
printf '%s' "$5" > "$overlay/tests/test_notify.py"
printf '%s' "$6" > "$overlay/.fake-harness/attempt-2.yaml"
set -- "$1" "$2" "$overlay" "$3"
"""
    + MAKE_GATES_ORIGIN
)

#: The consult block added to the copy of `story.yaml`'s `build` row, before its timeout.
CONSULT_BLOCK = """\
    consult:
      model: fake-model
      skill: senior-consult
      on: [blocked]
      timeout_min: 5
      prompts:
        dispatch: >-
          Run the skill {skill} at the blocking condition "{condition}".
          Write your decision to {decision}.
        answer: 'Answer from the senior reviewer to the blocking condition "{condition}": {answer}'
"""
BUILD_TIMEOUT = "    timeout_min: 90\n"


class ConsultOrigin(GatesFixture):
    """The gates origin with the module's existing test file and senior scenario in it."""

    def make_consult(self) -> str:
        name = f"consult-{uuid4()}"
        head = [str(self.directory), name, self.bmad_version]
        files = [TEST_FILE, SENIOR_SCENARIO]
        here, inside = [*head, SOURCE_HERE, *files], [*head, SOURCE_IN_CONTAINER, *files]
        self._either(MAKE_CONSULT_ORIGIN, here, inside, "create the consult fixture")
        return self.url(name)


def save_consult_pair(api: httpx.Client) -> str:
    """`story.yaml` with the consult block, then `epic.yaml` calling it; the epic's name."""
    story = unique("e2e-consult-story")
    text = fixture_text(STORY, NAME=story)
    assert text.count(BUILD_TIMEOUT) == 1, "story.yaml's build row no longer ends as expected"
    response = api.post(
        f"/api/v1/templates/{story}/versions",
        json={"yaml": text.replace(BUILD_TIMEOUT, CONSULT_BLOCK + BUILD_TIMEOUT)},
    )
    assert response.status_code == HTTP_CREATED, response.text
    return save_fixture(api, "epic.yaml", unique("e2e-consult"), STORY=story)


@pytest.fixture(scope="module")
def api(stack: str, bearer: dict[str, str]) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=TIMEOUT_SECONDS) as client:
        yield client


@pytest.fixture(scope="module")
def origin(stack: str, bmad_version: str) -> ConsultOrigin:
    return ConsultOrigin(Settings().work_dir, bmad_version)


@pytest.fixture(scope="module")
def consulted(api: httpx.Client, origin: ConsultOrigin, test_mode: None) -> Iterator[Any]:
    """A Run walked until story 1's build row is done, or failing by name where it stopped."""
    project_id = create_project(api)
    created = api.post(
        f"{PROJECTS}/{project_id}/repositories",
        json={
            "url": origin.make_consult(),
            "default_branch": "main",
            "quality_gate_command": QUALITY_GATE,
            "unit_test_command": QUALITY_GATE,
        },
    )
    assert created.status_code == HTTP_CREATED, created.text
    assert not created.json().get("test_globs"), created.json()
    repository_id = str(created.json()["id"])
    clone_check(api, repository_id)

    started = api.post(
        RUNS,
        json={
            "template_name": save_consult_pair(api),
            "template_version": 1,
            "project_id": project_id,
            "repository_id": repository_id,
            "base_branch": "main",
            "budget_usd": "5",
            "harness": "fake",
            "inputs": {"spec_folder": SPEC_FOLDER, "branch": f"epics/consult-{uuid4().hex}"},
        },
    )
    assert started.status_code == HTTP_CREATED, started.text
    run_id = str(started.json()["run"]["id"])
    try:
        yield poll_until(
            api,
            run_id,
            lambda detail: step_status(detail, BUILD) in ("done", "blocked"),
            "story 1's build row leaving its blocked stop",
        )
    finally:
        api.post(f"{RUNS}/{run_id}/signals", json={"kind": "cancel"})


def records(detail: dict[str, Any], event: str) -> list[dict[str, Any]]:
    return [entry for entry in detail["gate_record"] if entry["event"] == event]


def test_the_decision_path_the_scenario_wrote_is_the_consults(consulted: dict[str, Any]) -> None:
    """Guards the constant the senior's scenario was written with, by name."""
    build = next(step for step in consulted["steps"] if step["path"] == BUILD)

    assert build["seq"] == BUILD_SEQ, f"the build row is seq {build['seq']}: update BUILD_SEQ"


def test_the_senior_approval_of_an_unfrozen_file_resumes_the_story(
    consulted: dict[str, Any],
) -> None:
    build = next(step for step in consulted["steps"] if step["path"] == BUILD)

    assert build["status"] == "done", consulted["alert"]
    assert build["attempts"] == AGENT_ATTEMPTS
    assert not records(consulted, "blocked"), consulted["gate_record"]


def test_the_approval_is_recorded_as_the_seniors(consulted: dict[str, Any]) -> None:
    [accept] = records(consulted, "senior_accept")
    [answer] = records(consulted, "senior_answer")

    assert (accept["actor"], accept["path"]) == ("senior", BUILD)
    assert APPROVED in accept["text"]
    assert REASON in accept["text"]
    assert (answer["actor"], answer["path"], answer["mode"]) == ("senior", BUILD, "session")
    assert "consult failed" not in " ".join(entry["text"] for entry in consulted["gate_record"])


def test_the_run_never_lists_the_unfrozen_approved_file_among_its_accepted_paths(
    api: httpx.Client, consulted: dict[str, Any]
) -> None:
    """Review of PR #149, 2027-01-01 (issue #71 decision: nothing is exempted for it): an
    accepted path is subtracted by the merge-edit and push checks, so an unfrozen one is not."""
    detail = detail_of(api, consulted["run"]["id"])

    assert APPROVED not in detail["run"]["accepted_paths"]
