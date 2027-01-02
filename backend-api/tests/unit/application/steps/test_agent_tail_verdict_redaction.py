"""A `spec-gate` verdict carries none of the Run's Project values (issue #170 item 2; AD-34).

The verdict's text and fields are the agent's step file, stored as `attempt.verdict_text` /
`verdict_fields` and forwarded to an initiative's owner Runs, so they are redacted where the
`agent` row's route makes them, like its reason.
"""

from __future__ import annotations

from dataclasses import replace

from orchestrator.application.steps import agent_tail
from orchestrator.application.steps.context import StepContext
from orchestrator.domain.ports.harness import HarnessResult
from orchestrator.domain.values import StepResult
from tests.unit.application.steps.agent_tail_fixtures import (
    LOG_PATH,
    SESSION_ID,
    SPEC_FOLDER,
    a_tail_world,
    contracted,
)
from tests.unit.application.steps.test_agent_failure_project_redaction import with_values
from tests.unit.fakes.harness import FakeHarness  # noqa: F401

GATE = f"{SPEC_FOLDER}/gate.md"
VALUE = "s3cr3t-value"


def gate_text() -> str:
    return (
        "---\nstatus: fail\nowners: [ux, tech]\n"
        f"note: rotate {VALUE}\nnested:\n  - key: {VALUE}\n---\n\n"
        f"- the token {VALUE} is in the spec\n"
    )


def run_tail(env_value: str) -> StepResult:
    expect = {
        "files": [GATE],
        "status_in": [],
        "success": ["pass", "fail"],
        "blocked": ["blocked"],
        "checkpoint": [],
        "misconfigured_when": [],
    }
    world = a_tail_world(files={GATE: gate_text()}, with_resolved=contracted(expect=expect))
    ctx: StepContext = replace(world.ctx, row=world.row.model_copy(update={"role": "spec-gate"}))
    ctx = with_values(ctx, API_TOKEN=env_value)
    harness_result = HarnessResult(session_id=SESSION_ID, exit_code=0, log_path=LOG_PATH)
    return agent_tail.tail(ctx, world.attempt, harness_result)


def test_the_verdict_text_carries_no_project_value() -> None:
    result = run_tail(VALUE)

    assert result.status == "done"
    assert result.verdict is not None
    assert VALUE not in result.verdict.text


def test_the_verdict_fields_carry_no_project_value() -> None:
    result = run_tail(VALUE)

    assert result.verdict is not None
    assert result.verdict.word == "fail"
    assert result.verdict.fields["owners"] == ["ux", "tech"]
    assert VALUE not in repr(result.verdict.fields)


def test_another_projects_verdict_keeps_its_text() -> None:
    result = run_tail("another-value")

    assert result.verdict is not None
    assert VALUE in result.verdict.text
