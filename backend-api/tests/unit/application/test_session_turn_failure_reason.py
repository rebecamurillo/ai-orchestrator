"""A session turn's non-zero exit carries its reason (issue #89 A4, 2026-12-23).

A `conversation` step's turn and a senior session's turn close through the same
`session_dispatch._run`; a failed one used to close `error` with no `output_ref`, so the
initiative page's failure reason (`attempt.output_ref`) was empty. It now carries the
sentence an `agent` row parks with: a gateway never reached, a provider's credit or rate
failure, a 5xx or a refused connection — or `harness exit {code}` when nothing names it.
"""

from __future__ import annotations

from dataclasses import replace
from decimal import Decimal
from typing import Any

from orchestrator.application.rules.harness_failure import GATEWAY_UNREACHABLE
from orchestrator.application.rules.provider_failure import PROVIDER_ERROR
from orchestrator.application.rules.routing import HARNESS_EXIT
from orchestrator.application.use_cases.session_turn import SESSION_CLOSED, run_turn
from orchestrator.domain.entities.attempt import Attempt
from orchestrator.domain.ports.harness import HarnessUsage
from tests.unit.application.session_turn_fixtures import TurnWorld, a_result, a_turn_world
from tests.unit.fakes.logs import FakeLogReader

BAD_GATEWAY = "API Error: 502 Bad Gateway"
CREDITS = "API Error: 402 Insufficient credits"
WORKED = HarnessUsage(tokens_in=900, tokens_out=420, cost_usd=Decimal("0.5"))


def closed(world: TurnWorld) -> Attempt:
    return world.turn()


def test_a_502_after_real_work_is_the_turns_failure_reason() -> None:
    raw = {"type": "result", "is_error": True, "result": BAD_GATEWAY}
    world = a_turn_world(results=[a_result(exit_code=1, raw_result=raw, usage=WORKED)])

    turn = closed(world)

    assert (turn.status, turn.exit_code) == ("error", 1)
    assert turn.output_ref == GATEWAY_UNREACHABLE.format(message=BAD_GATEWAY)


def test_a_gateway_never_reached_is_named_as_the_agent_row_names_it() -> None:
    raw = {"is_error": True, "result": CREDITS}
    never = HarnessUsage(tokens_in=0, tokens_out=0, cost_usd=Decimal(0))
    world = a_turn_world(results=[a_result(exit_code=1, raw_result=raw, usage=never)])

    assert closed(world).output_ref == GATEWAY_UNREACHABLE.format(message=CREDITS)


def test_a_credit_failure_after_work_is_a_provider_error() -> None:
    raw = {"is_error": True, "result": CREDITS}
    world = a_turn_world(results=[a_result(exit_code=1, raw_result=raw, usage=WORKED)])

    assert closed(world).output_ref == PROVIDER_ERROR.format(message=CREDITS)


def test_a_failure_nothing_names_keeps_the_exit_code() -> None:
    world = a_turn_world(results=[a_result(exit_code=3)])

    turn = closed(world)

    assert (turn.status, turn.output_ref) == ("error", HARNESS_EXIT.format(code=3))


def test_the_log_tail_is_read_when_the_result_object_named_nothing() -> None:
    world = a_turn_world(results=[a_result(exit_code=1, usage=WORKED)])
    line = "Error: connect ECONNREFUSED 127.0.0.1:4000"
    reader = FakeLogReader(lines_by_path={"/work/x.log": [line]})
    posted = world.post()

    run_turn(replace(world.ports, step=replace(world.step, logs=reader)), posted.attempt_id)
    world.commit(posted.attempt_id)

    assert world.attempt(posted.attempt_id).output_ref == GATEWAY_UNREACHABLE.format(message=line)


def test_a_clean_exit_carries_no_failure_reason() -> None:
    world = a_turn_world(results=[a_result(exit_code=0)])

    turn = closed(world)

    assert (turn.status, turn.output_ref) == ("done", None)


def test_a_session_closed_under_the_turn_keeps_its_own_words() -> None:
    world = a_turn_world(results=[a_result(exit_code=143)])
    posted = world.post()
    start = world.harness.start

    def cancelled_first(**kwargs: Any) -> Any:
        world.session.send("cancel")
        return start(**kwargs)

    world.harness.start = cancelled_first  # type: ignore[method-assign]
    world.run(posted.attempt_id)
    world.commit(posted.attempt_id)

    assert world.attempt(posted.attempt_id).output_ref == SESSION_CLOSED
