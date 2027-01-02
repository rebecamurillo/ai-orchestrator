"""`agent_failure.redacted`: a routed result's reasons carry none of the Run's Project values
(issue #163; AD-34)."""

from __future__ import annotations

from orchestrator.application.steps.agent import AgentExecutor
from orchestrator.application.steps.agent_failure import redacted
from orchestrator.domain.redaction import REDACTION
from orchestrator.domain.values import Park, StepResult
from tests.unit.application.steps.agent_tail_fixtures import a_tail_world
from tests.unit.application.steps.test_agent_failure_project_redaction import with_values

VALUE = "s3cr3t-value"


def test_a_result_with_no_park_keeps_its_status_and_loses_the_value_from_its_reason() -> None:
    result = StepResult(status="error", gate="liveness", reason=f"said {VALUE}")

    out = redacted(result, (VALUE,))

    assert out.park is None
    assert out.reason == f"said {REDACTION}"


def test_a_result_with_no_reason_stays_without_one() -> None:
    result = StepResult(status="done", gate="liveness")

    assert redacted(result, (VALUE,)) == result


def test_a_parked_result_loses_the_value_from_both_reasons() -> None:
    park = Park(kind="blocked", reason=f"park {VALUE}", path="p")
    result = StepResult(status="blocked", gate="liveness", reason=f"why {VALUE}", park=park)

    out = redacted(result, (VALUE,))

    assert out.reason == f"why {REDACTION}"
    assert out.park is not None
    assert out.park.reason == f"park {REDACTION}"
    assert out.park.path == "p"


def test_no_values_leave_the_result_as_it_is() -> None:
    result = StepResult(status="error", gate="liveness", reason=f"said {VALUE}")

    assert redacted(result, ()) is result


def test_a_done_story_with_project_values_routes_done() -> None:
    world = a_tail_world()

    result = AgentExecutor().execute(with_values(world.ctx, API_TOKEN=VALUE))

    assert result.status == "done"
    assert result.park is None
