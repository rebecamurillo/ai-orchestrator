"""`budget.exhausted`: under one cent left, no harness may be dispatched (issue #97)."""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

import pytest

from orchestrator.application.rules.budget import exhausted
from orchestrator.domain.entities.run import Run
from orchestrator.domain.ids import new_id

NOW = datetime(2026, 1, 1, tzinfo=UTC)
PROJECT_ID = UUID("01960000-0000-7000-9000-0000000000a1")
REPOSITORY_ID = UUID("01960000-0000-7000-9000-0000000000b1")


def a_run(*, budget_usd: Decimal | None, gate: Decimal) -> Run:
    return Run(
        id=new_id(),
        project_id=PROJECT_ID,
        repository_id=REPOSITORY_ID,
        template_name="epic",
        template_version=1,
        status="running",
        budget_usd=budget_usd,
        spend_usd=gate,
        gate_spend_usd=gate,
        created_at=NOW,
    )


def test_a_run_without_a_budget_is_never_exhausted() -> None:
    assert exhausted(a_run(budget_usd=None, gate=Decimal("9999"))) is False


@pytest.mark.parametrize("gate", [Decimal("9.99"), Decimal("5"), Decimal("0")])
def test_a_cent_or_more_left_is_not_exhausted(gate: Decimal) -> None:
    assert exhausted(a_run(budget_usd=Decimal("10.00"), gate=gate)) is False


@pytest.mark.parametrize("gate", [Decimal("10.00"), Decimal("9.996"), Decimal("10.50")])
def test_zero_under_a_cent_or_a_negative_remainder_is_exhausted(gate: Decimal) -> None:
    assert exhausted(a_run(budget_usd=Decimal("10.00"), gate=gate)) is True
