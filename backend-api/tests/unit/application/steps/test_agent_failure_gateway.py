"""`steps/agent_failure.py` naming a 5xx gateway (issue #89 A4, 2026-12-23): an `agent` row
that fails after real work on `API Error: 502` parks `gateway unreachable`, and
`failure_reason` runs every classifier the row's route runs, in its order."""

from __future__ import annotations

from dataclasses import replace

from orchestrator.application.rules.harness_failure import GATEWAY_UNREACHABLE
from orchestrator.application.rules.provider_failure import PROVIDER_ERROR
from orchestrator.application.steps.agent import AgentExecutor
from orchestrator.application.steps.agent_failure import failure_reason, provider_reason
from orchestrator.domain.ports.harness import HarnessResult
from tests.unit.application.steps.agent_tail_fixtures import LOG_PATH, SESSION_ID, a_tail_world
from tests.unit.application.steps.test_agent_failure import (
    NEVER_REACHED,
    WORKED,
    failed_after_work,
    parked_reason,
)
from tests.unit.fakes.logs import FakeLogReader

BAD_GATEWAY = "API Error: 502 Bad Gateway"
CREDITS = "API Error: 402 Insufficient credits"


def a_result(
    raw: dict[str, object] | None, *, exit_code: int = 1, worked: bool = True
) -> HarnessResult:
    return HarnessResult(
        session_id=SESSION_ID,
        exit_code=exit_code,
        log_path=LOG_PATH,
        usage=WORKED if worked else NEVER_REACHED,
        raw_result=raw,
    )


def test_a_502_after_real_work_parks_as_an_unreachable_gateway() -> None:
    raw = {"type": "result", "is_error": True, "result": BAD_GATEWAY}

    result = AgentExecutor().execute(failed_after_work(raw=raw).ctx)

    assert parked_reason(result) == GATEWAY_UNREACHABLE.format(message=BAD_GATEWAY)


def test_a_refused_connection_in_the_log_tail_is_read_when_the_result_named_nothing() -> None:
    line = "Error: connect ECONNREFUSED 127.0.0.1:4000"

    result = AgentExecutor().execute(failed_after_work(log=[line]).ctx)

    assert parked_reason(result) == GATEWAY_UNREACHABLE.format(message=line)


def test_a_credit_failure_is_named_before_a_5xx_in_the_same_tail() -> None:
    world = failed_after_work(log=["Error: 502 Bad Gateway", f"Error: {CREDITS}"])

    assert parked_reason(AgentExecutor().execute(world.ctx)).startswith("provider error: ")


def test_failure_reason_names_a_gateway_never_reached_first() -> None:
    ctx = a_tail_world().ctx
    raw = {"is_error": True, "result": CREDITS}

    unreached = failure_reason(ctx, a_result(raw, worked=False))
    worked = failure_reason(ctx, a_result(raw))

    assert unreached == GATEWAY_UNREACHABLE.format(message=CREDITS)
    assert worked == PROVIDER_ERROR.format(message=CREDITS)


def test_failure_reason_reads_the_5xx_and_nothing_on_a_clean_or_unknown_exit() -> None:
    ctx = a_tail_world().ctx
    gateway = {"is_error": True, "result": BAD_GATEWAY}

    assert failure_reason(ctx, a_result(gateway)) == GATEWAY_UNREACHABLE.format(message=BAD_GATEWAY)
    assert failure_reason(ctx, a_result({"is_error": True, "result": "segfault"})) is None
    assert failure_reason(ctx, a_result(None, exit_code=0)) is None


def test_failure_reason_reads_the_log_through_the_port() -> None:
    world = a_tail_world()
    reader = FakeLogReader(lines_by_path={str(LOG_PATH): ["Error: 503 Service Unavailable"]})
    ctx = replace(world.ctx, ports=replace(world.ctx.ports, logs=reader))

    found = provider_reason(ctx, a_result(None))

    assert found == GATEWAY_UNREACHABLE.format(message="Error: 503 Service Unavailable")
