"""A consult with under one cent of budget left dispatches no senior and fails closed
`no remaining budget` (issue #97, triage scope 2026-12-25)."""

from __future__ import annotations

from decimal import Decimal

from orchestrator.application.steps.agent import AgentExecutor
from orchestrator.domain.values import Consult, Park
from tests.unit.application.consult_fixtures import QUESTION, a_consult_world
from tests.unit.application.steps.agent_fixtures import ROW_PATH, a_run

WRITES = {"mark_started", "update", "mark_finished"}


def test_a_consult_with_under_a_cent_left_dispatches_nothing() -> None:
    world = a_consult_world(
        run=a_run(
            budget_usd=Decimal("5.00"), spend_usd=Decimal("4.996"), gate_spend_usd=Decimal("4.996")
        )
    )

    result = AgentExecutor().execute(world.ctx)

    assert world.harness.calls == []
    reason = f"{QUESTION} · consult failed: no remaining budget"
    assert result.status == "blocked"
    assert result.reason == reason
    assert result.park == Park(kind="blocked", reason=reason, path=ROW_PATH)
    assert result.consult == Consult(kind="blocked", question=QUESTION, outcome="failed")
    assert [call[0] for call in world.attempts.calls if call[0] in WRITES] == []
