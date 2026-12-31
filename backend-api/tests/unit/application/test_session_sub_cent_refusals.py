"""A session start, message or retry with under one cent of budget left is refused
`no remaining budget` (issue #97, triage scope 2026-12-25): no turn is enqueued."""

from __future__ import annotations

from decimal import Decimal

from orchestrator.application.use_cases.session_checks import NO_BUDGET
from orchestrator.domain.errors import Conflict
from tests.unit.application.session_turn_fixtures import TurnWorld, a_turn_world
from tests.unit.application.test_session_retry import failed_world
from tests.unit.application.test_session_retry import refused as retry_refused
from tests.unit.application.test_session_start import a_session_world, refused
from tests.unit.application.test_session_turn_message import refused as turn_refused

BUDGET = Decimal("10")
SUB_CENT_GATE = BUDGET - Decimal("0.004")


def under_a_cent(world: TurnWorld) -> TurnWorld:
    run = world.session.world.stored_run()
    world.session.world.ports.runs.update(
        run.model_copy(
            update={
                "budget_usd": BUDGET,
                "spend_usd": Decimal("0"),
                "gate_spend_usd": SUB_CENT_GATE,
            }
        )
    )
    return world


def test_a_session_start_with_under_a_cent_left_is_refused() -> None:
    session = a_session_world(
        budget_usd=BUDGET, spend_usd=Decimal("0"), gate_spend_usd=SUB_CENT_GATE
    )

    assert refused(session, Conflict) == NO_BUDGET


def test_a_session_message_with_under_a_cent_left_is_refused() -> None:
    assert turn_refused(under_a_cent(a_turn_world()), Conflict) == NO_BUDGET


def test_a_session_retry_with_under_a_cent_left_is_refused() -> None:
    retry_refused(under_a_cent(failed_world()), NO_BUDGET)
