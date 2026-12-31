"""A conversation step closed in an earlier round, left out of the current one (issue #109,
2026-12-25): it reads `done` from the Run that closed it, with the round that closed it.

The sequence is this module's own (hard rule 6): `spec` with two conversation steps, `intake`
and `product`, then the gate.
"""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

from orchestrator.application.use_cases.initiative_views import initiative_detail
from orchestrator.domain.entities.initiative import FrozenSequence, Initiative
from orchestrator.domain.entities.project_package import StepDecl
from orchestrator.domain.entities.run import Run
from tests.unit.application.initiative_read_world import ReadWorld, sequence

CLOSED = datetime(2026, 11, 24, 21, 30, tzinfo=UTC)
NOT_IN_ROUND = "not in this round"


def two_talks() -> FrozenSequence:
    base = sequence()
    spec = base.workflows[0]
    intake, gate = spec.steps
    product = StepDecl(
        id="product",
        kind="conversation",
        skill="s",
        persona="pm",
        file="PRODUCT.md",
        writes=("SPEC.md",),
    )
    spec = spec.model_copy(update={"steps": (intake, product, gate)})
    return base.model_copy(update={"workflows": (spec, *base.workflows[1:])})


def talk(name: str) -> dict[str, Any]:
    return {"with_resolved": {"step": name}, "label": name}


def round_two(world: ReadWorld, initiative: Initiative) -> Run:
    """R2 reopened `product`: its `intake` row is the round's skip, `product` is parked."""
    second = world.run(
        initiative,
        minutes=30,
        initiative_round=2,
        status="needs_you",
        inputs={"round_steps": "product"},
        park_kind="conversation",
        park_path="steps[2]",
        park_seq=2,
    )
    world.row(second, 1, status="skipped", reason=NOT_IN_ROUND, **talk("intake"))
    world.row(second, 2, path="steps[2]", status="checkpoint", **talk("product"))
    return second


def reopened_world() -> tuple[ReadWorld, Initiative, Run, Run]:
    world = ReadWorld()
    initiative = world.initiative(round=2, sequence=two_talks())
    first = world.run(initiative, status="done")
    intake = world.row(first, 1, status="done", **talk("intake"))
    world.turn(intake, 1, ended_at=CLOSED)
    product = world.row(first, 2, path="steps[2]", status="done", **talk("product"))
    world.turn(product, 2, ended_at=CLOSED)
    second = round_two(world, initiative)
    return world, initiative, first, second


def steps_of(world: ReadWorld, initiative: Initiative) -> dict[str, Any]:
    detail = initiative_detail(world.ports, initiative.id)
    return {s.id: s for s in detail.workflows[0].steps}


def test_a_step_closed_in_an_earlier_round_reads_done_from_the_run_that_closed_it() -> None:
    world, initiative, first, _ = reopened_world()

    intake = steps_of(world, initiative)["intake"]

    assert intake.status == "done"
    assert intake.run_id == first.id
    assert intake.line == "closed 2026-11-24 · round 1"
    assert (intake.token, intake.files_state) == ("DON", "done")


def test_a_step_closed_in_an_earlier_round_counts_as_an_item_done() -> None:
    world, initiative, _, _ = reopened_world()

    detail = initiative_detail(world.ports, initiative.id)

    assert (detail.totals.items_done, detail.totals.items_unit) == (1, "steps")


def test_a_step_the_round_names_still_reads_from_the_round() -> None:
    world, initiative, _, second = reopened_world()

    product = steps_of(world, initiative)["product"]

    assert product.run_id == second.id
    assert product.status in ("running", "waiting for her")


def test_a_round_skip_with_no_earlier_close_still_reads_not_in_this_round() -> None:
    world = ReadWorld()
    initiative = world.initiative(round=2, sequence=two_talks())
    first = world.run(initiative, status="cancelled")
    world.row(first, 1, status="checkpoint", **talk("intake"))
    second = round_two(world, initiative)

    intake = steps_of(world, initiative)["intake"]

    assert (intake.status, intake.line, intake.run_id) == ("skipped", NOT_IN_ROUND, second.id)


def test_a_step_closed_in_the_current_round_reads_closed_without_a_round() -> None:
    world = ReadWorld()
    initiative = world.initiative(round=2, sequence=two_talks())
    world.run(initiative, status="done")
    second = world.run(initiative, minutes=30, initiative_round=2, status="running")
    intake = world.row(second, 1, status="done", **talk("intake"))
    world.turn(intake, 1, ended_at=CLOSED)
    world.row(second, 2, path="steps[2]", status="running", **talk("product"))

    step = steps_of(world, initiative)["intake"]

    assert (step.status, step.line, step.run_id) == ("done", "closed 2026-11-24", second.id)
