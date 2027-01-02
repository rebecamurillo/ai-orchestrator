"""A park reason taken from the harness's result object carries no Project value (issue #157
review; AD-34, hard rule 5).

The result object's `result` text never passes the log reader, and the reason goes to the
API, the alert and the chat post. `steps/agent_failure.py` redacts it with the Run's Project
values, in every form `domain/redaction.redaction_forms` names, before the reason is cut to
its length, so a cut never leaves part of a value.
"""

from __future__ import annotations

from dataclasses import replace

from orchestrator.application.rules import harness_failure, provider_failure
from orchestrator.application.steps.agent import AgentExecutor
from orchestrator.application.steps.agent_failure import failure_reason, provider_reason
from orchestrator.application.steps.context import ProjectContext, StepContext
from orchestrator.domain.redaction import REDACTION
from orchestrator.domain.values import StepResult
from tests.unit.application.steps.agent_tail_fixtures import a_tail_world
from tests.unit.application.steps.test_agent_failure import failed_after_work
from tests.unit.application.steps.test_agent_failure_gateway import a_result
from tests.unit.fakes.logs import FakeLogReader

VALUE = "proj-value-157"
MULTI_LINE = "-----BEGIN KEY-----\nAAAABBBBCCCC\n-----END KEY-----"
CREDITS = f"API Error: 402 Insufficient credits on account {VALUE}"
REFUSED = f"connect ECONNREFUSED for account {VALUE}"


def with_values(ctx: StepContext, **env_vars: str) -> StepContext:
    assert ctx.ports.run_env is not None
    run_env = replace(ctx.ports.run_env, project=ProjectContext(env_vars=env_vars))
    return replace(ctx, ports=replace(ctx.ports, run_env=run_env))


def without_run_env(ctx: StepContext) -> StepContext:
    return replace(ctx, ports=replace(ctx.ports, run_env=None))


def park_reason(result: StepResult) -> str:
    assert result.park is not None
    assert result.reason is not None
    assert result.park.reason == result.reason
    return result.reason


def test_a_provider_failure_in_the_result_object_parks_without_the_value() -> None:
    world = failed_after_work(raw={"type": "result", "is_error": True, "result": CREDITS})

    reason = park_reason(AgentExecutor().execute(with_values(world.ctx, API_KEY=VALUE)))

    assert reason.startswith("provider error: ")
    assert VALUE not in reason
    assert reason.endswith(f"account {REDACTION}")


def test_an_unreachable_gateway_in_the_result_object_parks_without_the_value() -> None:
    raw = {"type": "result", "is_error": True, "result": REFUSED}
    world = failed_after_work(raw=raw, usage=None)

    result = AgentExecutor().execute(with_values(world.ctx, API_KEY=VALUE))

    assert VALUE not in repr(result)
    assert result.reason == harness_failure.GATEWAY_UNREACHABLE.format(
        message=f"connect ECONNREFUSED for account {REDACTION}"
    )


def test_a_5xx_in_the_result_object_after_real_work_parks_without_the_value() -> None:
    raw = {"type": "result", "is_error": True, "result": f"API Error: 502 Bad Gateway {VALUE}"}
    world = failed_after_work(raw=raw)

    reason = park_reason(AgentExecutor().execute(with_values(world.ctx, API_KEY=VALUE)))

    assert reason == provider_failure.GATEWAY_UNREACHABLE.format(
        message=f"API Error: 502 Bad Gateway {REDACTION}"
    )


def test_failure_reason_redacts_both_routes_for_a_session_turn() -> None:
    ctx = with_values(a_tail_world().ctx, API_KEY=VALUE)
    raw = {"is_error": True, "result": CREDITS}

    unreached = failure_reason(ctx, a_result(raw, worked=False))
    worked = failure_reason(ctx, a_result(raw))

    assert unreached is not None
    assert worked is not None
    assert VALUE not in unreached
    assert VALUE not in worked
    assert unreached.endswith(f"account {REDACTION}")
    assert worked.endswith(f"account {REDACTION}")


def test_a_value_at_the_cut_is_redacted_before_the_reason_is_cut() -> None:
    padding = "x " * ((harness_failure.MAX_MESSAGE - 10) // 2)
    raw = {"is_error": True, "result": f"API Error: 402 {padding}{VALUE} and more after it"}
    ctx = with_values(a_tail_world().ctx, API_KEY=VALUE)

    for reason in (
        failure_reason(ctx, a_result(raw, worked=False)),
        failure_reason(ctx, a_result(raw)),
    ):
        assert reason is not None
        assert VALUE[:4] not in reason


def test_a_multi_line_value_in_the_result_object_is_redacted_before_it_is_collapsed() -> None:
    raw = {"is_error": True, "result": f"API Error: 402 key was\n{MULTI_LINE}\nend"}
    ctx = with_values(a_tail_world().ctx, KEY=MULTI_LINE)

    reason = failure_reason(ctx, a_result(raw, worked=False))

    assert reason == harness_failure.GATEWAY_UNREACHABLE.format(
        message=f"API Error: 402 key was {REDACTION} end"
    )


def test_a_provider_failure_read_from_the_log_tail_is_redacted_too() -> None:
    world = a_tail_world()
    line = f"Error: 503 Service Unavailable for {VALUE}"
    reader = FakeLogReader(lines_by_path={str(a_result(None).log_path): [line]})
    ctx = with_values(replace(world.ctx, ports=replace(world.ctx.ports, logs=reader)), K=VALUE)

    found = provider_reason(ctx, a_result(None))

    assert found == provider_failure.GATEWAY_UNREACHABLE.format(
        message=f"Error: 503 Service Unavailable for {REDACTION}"
    )


def test_a_context_with_no_run_env_reads_as_before() -> None:
    ctx = without_run_env(a_tail_world().ctx)
    raw = {"is_error": True, "result": CREDITS}

    assert failure_reason(ctx, a_result(raw, worked=False)) == (
        harness_failure.GATEWAY_UNREACHABLE.format(message=CREDITS)
    )
    assert failure_reason(ctx, a_result(raw)) == provider_failure.PROVIDER_ERROR.format(
        message=CREDITS
    )


def test_the_rules_redact_only_what_they_are_handed() -> None:
    raw = {"is_error": True, "result": CREDITS}

    assert harness_failure.gateway_unreachable(raw, 0) == (
        harness_failure.GATEWAY_UNREACHABLE.format(message=CREDITS)
    )
    assert harness_failure.gateway_unreachable(raw, 0, (VALUE,)) == (
        harness_failure.GATEWAY_UNREACHABLE.format(
            message=f"API Error: 402 Insufficient credits on account {REDACTION}"
        )
    )
    assert provider_failure.from_raw(raw, (VALUE,)) == provider_failure.PROVIDER_ERROR.format(
        message=f"API Error: 402 Insufficient credits on account {REDACTION}"
    )
    assert provider_failure.from_log([f"Error: {CREDITS}"], (VALUE,)) == (
        provider_failure.PROVIDER_ERROR.format(
            message=f"Error: API Error: 402 Insufficient credits on account {REDACTION}"
        )
    )
