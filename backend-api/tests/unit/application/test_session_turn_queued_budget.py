"""A session turn queued while the budget still held, and dispatched after an earlier turn
spent it below one cent, starts no harness (issue #97, review of PR #132 finding 1): the
budget is read again when the turn is dispatched, not only when it was queued."""

from __future__ import annotations

from decimal import Decimal

from orchestrator.application.use_cases.session_checks import NO_BUDGET
from orchestrator.application.use_cases.session_turn import REPLY, run_turn
from tests.unit.application.session_turn_fixtures import TurnWorld, a_turn_world

BUDGET = Decimal("1.00")


def spend_to(world: TurnWorld, gate: Decimal) -> None:
    """What the turn before this one billed, written after this one was queued."""
    run = world.session.world.stored_run()
    world.session.world.ports.runs.update(
        run.model_copy(
            update={"budget_usd": BUDGET, "spend_usd": Decimal("0"), "gate_spend_usd": gate}
        )
    )


def test_a_queued_turn_with_under_a_cent_left_dispatches_nothing_and_says_why() -> None:
    world = a_turn_world()
    spend_to(world, Decimal("0.95"))
    posted = world.post()
    spend_to(world, Decimal("1.01"))
    world.workspace().write(REPLY, "the turn before this one's reply")

    world.run(posted.attempt_id)
    world.commit(posted.attempt_id)

    assert world.harness.called("start") == []
    assert world.harness.called("resume") == []
    turn = world.attempt(posted.attempt_id)
    assert turn.status == "error"
    assert turn.output_ref == NO_BUDGET
    assert turn.ended_at is not None
    assert turn.start_sha is None
    assert turn.reply == ""


def test_a_queued_turn_with_a_sub_cent_positive_remainder_is_refused_too() -> None:
    world = a_turn_world()
    spend_to(world, Decimal("0.95"))
    posted = world.post()
    spend_to(world, BUDGET - Decimal("0.004"))

    assert run_turn(world.ports, posted.attempt_id) is None

    assert world.harness.called("start") == []
    assert world.attempt(posted.attempt_id).output_ref == NO_BUDGET


def test_a_queued_turn_with_a_cent_left_dispatches_with_that_cent() -> None:
    world = a_turn_world()
    spend_to(world, Decimal("0.95"))
    posted = world.post()
    spend_to(world, BUDGET - Decimal("0.01"))

    world.run(posted.attempt_id)

    [start] = world.harness.called("start")
    assert start["budget_usd_remaining"] == Decimal("0.01")
    assert world.attempt(posted.attempt_id).output_ref != NO_BUDGET
