"""A park reason an agent wrote carries none of the Run's Project values (issue #163; AD-34).

A `blocked` Story file's `## Auto Run Result` section, the `story blocked: …` condition a
`protected_path` park names, and the senior's view of an escalated consult become the stored
park reason that the Run detail, MCP and the chat post read. Each is redacted with the Run's
Project values where it is made, as #162 redacts provider reasons. A Project with no values,
or another Project's, parks with the same text as before.
"""

from __future__ import annotations

from orchestrator.application.steps.agent import AgentExecutor
from orchestrator.domain.ports.git import Change
from orchestrator.domain.redaction import REDACTION
from orchestrator.domain.values import StepResult
from tests.unit.application.consult_fixtures import QUESTION, a_consult_world, a_decision
from tests.unit.application.steps.agent_tail_fixtures import a_section, a_story, a_tail_world
from tests.unit.application.steps.test_agent_failure_project_redaction import with_values
from tests.unit.application.steps.test_agent_protected_paths import (
    SPEC_MD,
    a_git,
    a_protected_world,
)

VALUE = "s3cr3t-value"
CONDITION = f"needs {VALUE} rotated"


def parked(result: StepResult) -> tuple[str, str]:
    assert result.park is not None
    assert result.reason is not None
    return result.reason, result.park.reason


def test_a_blocked_story_files_condition_parks_without_the_project_value() -> None:
    world = a_tail_world(story=a_story("blocked", CONDITION))

    result = AgentExecutor().execute(with_values(world.ctx, API_TOKEN=VALUE))

    assert result.status == "blocked"
    for reason in parked(result):
        assert VALUE not in reason
        assert reason == a_section("blocked", f"needs {REDACTION} rotated")


def test_a_protected_path_park_names_the_blocked_condition_without_the_project_value() -> None:
    world = a_protected_world(
        story=a_story("blocked", CONDITION), git=a_git(Change(path=SPEC_MD, kind="modified"))
    )

    result = AgentExecutor().execute(with_values(world.ctx, API_TOKEN=VALUE))

    assert result.park is not None
    assert result.park.kind == "protected_path"
    for reason in parked(result):
        assert VALUE not in reason
        assert reason == (
            f"protected path modified: {SPEC_MD} · story blocked: needs {REDACTION} rotated"
        )


def test_an_escalated_consult_parks_the_seniors_view_without_the_project_value() -> None:
    world = a_consult_world(
        decision=a_decision("escalate", "", reason=f"the operator must rotate {VALUE}")
    )

    result = AgentExecutor().execute(with_values(world.ctx, API_TOKEN=VALUE))

    assert result.status == "blocked"
    for reason in parked(result):
        assert VALUE not in reason
        assert reason == f"{QUESTION} · senior: the operator must rotate {REDACTION}"


def test_another_projects_blocked_story_parks_its_condition_in_clear() -> None:
    world = a_tail_world(story=a_story("blocked", CONDITION))

    result = AgentExecutor().execute(with_values(world.ctx, API_TOKEN="another-value"))

    for reason in parked(result):
        assert reason == a_section("blocked", CONDITION)
