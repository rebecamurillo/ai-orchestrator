"""Issue #46: a `budget_raise` that leaves the Run on the routed stop underneath the budget
park restores that stop's own reason, not the budget sentence it no longer stands on.

AD-13: on a `blocked | checkpoint` row the raise rewrites `park_kind` to the row's status and
"the Question is the earlier gate record". `park_kind` was rewritten and `park_reason` was
not, so the Alert kept saying `budget $9.00 / $5.00` about a stop whose budget had just been
raised. The reason comes back from the routed stop's own record, the one
`budget_second_record` wrote over.
"""

from __future__ import annotations

from decimal import Decimal

from orchestrator.application.use_cases.apply_step_result import (
    apply_step_result,
    budget_second_record,
)
from orchestrator.application.use_cases.run_views_alert import build_alert
from orchestrator.application.use_cases.signal_run import signal_run
from orchestrator.application.use_cases.writers import Entry, record
from orchestrator.domain.statuses import StepStatus
from orchestrator.domain.values import Park, Signal, StepResult
from tests.unit.application.writer_fixtures import EPIC_PLAN, World, a_world

BUILD = "stories[0].build"
OTHER = "stories[1].build"
AFTER = "stories[1].after"
AGENT_WORDS = "session budget exhausted before implementation could start"
BUDGET_PARK = Park(kind="budget", reason="budget $9.00 / $5.00")


def over_budget(path: str) -> World:
    return a_world(
        "running",
        EPIC_PLAN,
        {path: "running"},
        budget_usd=Decimal("5"),
        spend_usd=Decimal("9"),
        gate_spend_usd=Decimal("9"),
    )


def route(world: World, path: str, status: StepStatus, reason: str) -> None:
    """The routed stop, then the budget park on top of it — `_spend_and_budget`'s shape."""
    result = StepResult(
        status=status,
        gate="liveness",
        reason=reason,
        park=Park(kind=status, reason=reason, path=path),
        budget_park=BUDGET_PARK,
    )
    apply_step_result(
        world.ports,
        world.run.id,
        world.row(path).seq,
        result,
        after_route=lambda run, row, res: budget_second_record(world.ports, run, row, res),
    )


def raise_budget(world: World) -> None:
    signal_run(
        world.signal_ports,
        world.run.id,
        Signal(kind="budget_raise", payload={"budget_usd": "60"}),
    )


def test_a_raise_over_a_blocked_row_restores_the_agents_own_reason() -> None:
    world = over_budget(BUILD)
    route(world, BUILD, "blocked", AGENT_WORDS)
    assert world.stored_run().park_kind == "budget"

    raise_budget(world)

    stored = world.stored_run()
    assert (stored.status, stored.park_kind, stored.park_path) == ("needs_you", "blocked", BUILD)
    assert stored.park_reason == AGENT_WORDS
    assert stored.budget_usd == Decimal("60")


def test_the_alert_after_the_raise_names_the_agents_reason() -> None:
    world = over_budget(BUILD)
    route(world, BUILD, "blocked", AGENT_WORDS)
    raise_budget(world)

    stored = world.stored_run()
    alert = build_alert(
        stored,
        None,
        row_kind="agent",
        rows=world.ports.steps.list_for_run(stored.id),
        park_row=world.row(BUILD),
        attempts_by_row={},
        records=world.records(),
    )

    assert alert is not None
    assert (alert.park_kind, alert.reason) == ("blocked", AGENT_WORDS)


def test_a_raise_over_a_checkpoint_row_restores_the_checkpoints_reason() -> None:
    world = over_budget(AFTER)
    route(world, AFTER, "checkpoint", "review the story")

    raise_budget(world)

    stored = world.stored_run()
    assert (stored.park_kind, stored.park_reason) == ("checkpoint", "review the story")


def test_the_reason_is_the_parked_rows_own_latest_stop() -> None:
    """An earlier `blocked` stop on the same row, and a later one on another row, are not it."""
    world = over_budget(BUILD)
    record(
        world.ports,
        world.stored_run(),
        Entry(event="blocked", actor="machine", path=BUILD, text="an earlier question"),
    )
    route(world, BUILD, "blocked", AGENT_WORDS)
    world.clock.advance(1)
    record(
        world.ports,
        world.stored_run(),
        Entry(event="blocked", actor="machine", path=OTHER, text="another row's question"),
    )

    raise_budget(world)

    assert world.stored_run().park_reason == AGENT_WORDS
