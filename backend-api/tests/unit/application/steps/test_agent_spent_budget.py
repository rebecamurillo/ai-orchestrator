"""An `agent` row with less than one cent of budget left dispatches nothing and parks `budget`
(issue #97, triage scope 2026-12-25): the harness is never handed an amount it rejects."""

from __future__ import annotations

from decimal import Decimal

import pytest

from orchestrator.application.steps.agent import AgentExecutor
from tests.unit.application.steps.agent_fixtures import a_run, a_world

BUDGET = Decimal("10.00")


@pytest.mark.parametrize(
    ("gate", "reason"),
    [
        (Decimal("10.00"), "budget $10.00 / $10.00"),
        (Decimal("9.996"), "budget $10.00 / $10.00"),
        (Decimal("10.50"), "budget $10.50 / $10.00"),
    ],
    ids=["zero-left", "under-a-cent-left", "overspent"],
)
def test_a_spent_budget_starts_no_harness_and_parks_budget(gate: Decimal, reason: str) -> None:
    world = a_world(run=a_run(budget_usd=BUDGET, gate_spend_usd=gate))

    outcome = AgentExecutor().execute(world.ctx)

    assert world.harness.called("start") == []
    assert world.harness.called("resume") == []
    assert outcome.park is not None
    assert outcome.park.kind == "budget"
    assert outcome.park.reason == reason
    assert "mark_started" not in [call[0] for call in world.attempts.calls]


def test_a_run_created_with_a_zero_budget_still_dispatches() -> None:
    world = a_world(run=a_run(budget_usd=Decimal("0"), gate_spend_usd=Decimal("0")))

    outcome = AgentExecutor().execute(world.ctx)

    assert len(world.harness.called("start")) == 1
    assert outcome.park is None or outcome.park.kind != "budget"


def test_a_positive_budget_with_under_a_cent_left_still_parks_budget() -> None:
    world = a_world(run=a_run(budget_usd=Decimal("0.05"), gate_spend_usd=Decimal("0.045")))

    outcome = AgentExecutor().execute(world.ctx)

    assert world.harness.called("start") == []
    assert outcome.park is not None
    assert outcome.park.kind == "budget"


def test_a_remainder_of_one_cent_still_dispatches_with_that_cent() -> None:
    world = a_world(run=a_run(budget_usd=BUDGET, gate_spend_usd=Decimal("9.99")))

    AgentExecutor().execute(world.ctx)

    [start] = world.harness.called("start")
    assert start["budget_usd_remaining"] == Decimal("0.01")
