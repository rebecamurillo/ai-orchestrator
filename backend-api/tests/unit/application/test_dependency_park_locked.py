"""The `dependency` park re-reads the dependent under its lock before it writes (issue #145).

Decision 2027-01-01 (the lead, on #145): the park is written only over a `get_for_update`
read of the dependent that is still `queued`, still has an empty `engine_ref` and still lists
the predecessor. A dependent that moved on between the unlocked read and the park is left as
stored: no update, no record, no announcement (AD-8, hard rule 4).
"""

from __future__ import annotations

from typing import Any

import pytest

from orchestrator.application.use_cases.writers import resolve_dependent
from orchestrator.domain.entities.run import Run
from orchestrator.domain.ids import new_id
from tests.unit.application.test_announce import announced
from tests.unit.application.writer_fixtures import PAIR_PLAN, World, a_world, build_run
from tests.unit.fakes.notifier import FakeNotifier


def a_dependent_of_a_failed_run() -> tuple[World, Run, FakeNotifier]:
    predecessor = build_run("failed")
    world = a_world("queued", PAIR_PLAN, {}, after_run_ids=(predecessor.id,))
    world.ports.runs.add(predecessor)
    notifier = announced(world)
    return world, predecessor, notifier


def moved_on(world: World, **update: Any) -> Run:
    """Take the unlocked copy, then let a concurrent writer commit `update` over the row."""
    stale = world.stored_run()
    world.ports.runs.runs[world.run.id] = stale.model_copy(update=update)  # type: ignore[attr-defined]
    return stale


def resolve(world: World, stale: Run, *, own_uow: bool) -> None:
    if own_uow:
        resolve_dependent(world.ports, None, stale)
        return
    with world.ports.uow:
        resolve_dependent(world.ports, None, stale, own_uow=False)
        world.ports.uow.commit()


@pytest.mark.parametrize("own_uow", [True, False])
def test_a_dependent_cancelled_between_the_read_and_the_park_stays_cancelled(
    own_uow: bool,
) -> None:
    world, _pred, notifier = a_dependent_of_a_failed_run()
    stale = moved_on(world, status="cancelled")

    resolve(world, stale, own_uow=own_uow)

    assert world.stored_run().status == "cancelled"
    assert world.stored_run().park_kind is None
    assert world.records() == []
    assert notifier.events == []


@pytest.mark.parametrize("own_uow", [True, False])
def test_a_dependent_enqueued_between_the_read_and_the_park_is_not_parked(
    own_uow: bool,
) -> None:
    world, _pred, notifier = a_dependent_of_a_failed_run()
    stale = moved_on(world, engine_ref={"workflow_id": "wf-1"})

    resolve(world, stale, own_uow=own_uow)

    assert world.stored_run().status == "queued"
    assert world.records() == []
    assert notifier.events == []


@pytest.mark.parametrize("own_uow", [True, False])
def test_a_dependent_that_no_longer_lists_the_predecessor_is_not_parked(
    own_uow: bool,
) -> None:
    world, _pred, notifier = a_dependent_of_a_failed_run()
    stale = moved_on(world, after_run_ids=(new_id(),))

    resolve(world, stale, own_uow=own_uow)

    assert world.stored_run().status == "queued"
    assert world.records() == []
    assert notifier.events == []


@pytest.mark.parametrize("own_uow", [True, False])
def test_the_park_is_written_over_a_locked_read_of_the_dependent(own_uow: bool) -> None:
    world, _pred, _notifier = a_dependent_of_a_failed_run()
    dep_id = world.run.id

    resolve(world, world.stored_run(), own_uow=own_uow)

    calls = world.ports.runs.calls  # type: ignore[attr-defined]
    assert world.stored_run().status == "needs_you"
    assert ("get_for_update", dep_id) in calls
    assert calls.index(("get_for_update", dep_id)) < calls.index(("update", dep_id))
