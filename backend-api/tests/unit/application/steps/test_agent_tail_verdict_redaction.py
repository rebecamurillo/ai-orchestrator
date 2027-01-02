"""A `spec-gate` verdict carries none of the Run's Project values where no reader routes on
it (issue #170 item 2; AD-34).

The verdict's text and fields are the agent's step file, stored as `attempt.verdict_text` /
`verdict_fields` and forwarded to an initiative's owner Runs, so they are redacted where the
`agent` row's route makes them, like its reason.

One reader routes on the stored fields: `initiative_next` reads the list under the gate's
`owners_key`, and that key is not known where the verdict is made. So the keys are never
redacted and a top-level list is kept as the agent wrote it: whatever the Project values,
the initiative routes exactly as it would without them.
"""

from __future__ import annotations

from dataclasses import replace

import pytest

from orchestrator.application.steps import agent_tail
from orchestrator.application.steps.context import StepContext
from orchestrator.domain.ports.harness import HarnessResult
from orchestrator.domain.values import StepResult
from tests.unit.application.initiative_transition_world import TransitionWorld
from tests.unit.application.steps.agent_tail_fixtures import (
    LOG_PATH,
    SESSION_ID,
    SPEC_FOLDER,
    a_tail_world,
    contracted,
)
from tests.unit.application.steps.test_agent_failure_project_redaction import with_values
from tests.unit.application.test_initiative_next import created, run_advance
from tests.unit.fakes.harness import FakeHarness  # noqa: F401

GATE = f"{SPEC_FOLDER}/gate.md"
VALUE = "s3cr3t-value"


def gate_text() -> str:
    return (
        "---\nstatus: fail\nowners: [ux, tech]\n"
        f"note: rotate {VALUE}\nnested:\n  key: {VALUE}\nfindings: [{VALUE}]\n---\n\n"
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


def test_the_verdict_fields_no_reader_routes_on_carry_no_project_value() -> None:
    result = run_tail(VALUE)

    assert result.verdict is not None
    assert result.verdict.word == "fail"
    assert result.verdict.fields["note"] == "rotate ***"
    assert result.verdict.fields["nested"] == {"key": "***"}


def test_a_top_level_list_is_kept_as_written() -> None:
    result = run_tail(VALUE)

    assert result.verdict is not None
    assert result.verdict.fields["owners"] == ["ux", "tech"]
    assert result.verdict.fields["findings"] == [VALUE]


def test_another_projects_verdict_keeps_its_text() -> None:
    result = run_tail("another-value")

    assert result.verdict is not None
    assert VALUE in result.verdict.text


@pytest.mark.parametrize("value", ["tech", "own", "s"])
def test_a_short_project_value_leaves_the_gate_routing_as_it_is(value: str) -> None:
    verdict = run_tail(value).verdict
    assert verdict is not None
    world = TransitionWorld()
    _, advance = world.spec_run("fail", text=verdict.text)
    [stored] = [a for a in world.attempt_rows.attempts.values() if a.verdict_word == "fail"]
    world.attempt_rows.update(stored.model_copy(update={"verdict_fields": verdict.fields}))

    routed = run_advance(world, advance)

    assert routed.blocked_reason is None
    [reopened] = created(world, 0, 2)
    assert reopened.inputs["round_steps"] == "ux,tech"
