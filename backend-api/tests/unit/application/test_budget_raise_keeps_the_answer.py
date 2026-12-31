"""A `budget_raise` over the stop `agent_env.spent` took before an attempt started hands the
row the signal that had resumed that attempt (issue #97, review of PR #132 finding 2).

The gap: `budget.check` parks after a step only when the gate figure is over the budget, and
`budget.exhausted` parks before a dispatch when under a cent is left. A row can end `blocked`
with the figure in between; the Operator answers; the answered attempt stops `budget` before
it starts; the raise resumes the row with `resume_event="budget_raise"`. The Operator's answer
must still reach the dispatch, as if the budget stop had not happened. A raise over a stop
taken after a dispatch is unchanged: the row is resumed with the raise record."""

from __future__ import annotations

from collections.abc import Iterator
from decimal import Decimal
from typing import Any

import pytest

from orchestrator.application.rules import budget
from orchestrator.application.steps import StepContext, StepPorts
from orchestrator.application.steps.agent_answer import resolved_signal
from orchestrator.application.steps.agent_prompt import compose_prompt
from orchestrator.application.steps.registry import EXECUTORS, register
from orchestrator.application.use_cases.walk import WalkPorts, run_row
from orchestrator.application.use_cases.writers import Entry, record
from orchestrator.domain.entities.gate_record import GateRecord
from orchestrator.domain.values import StepResult
from tests.unit.application.writer_fixtures import EPIC_PLAN, World, a_world, an_attempt
from tests.unit.fakes.clock import EPOCH, FakeClock
from tests.unit.fakes.git import FakeGit

BUILD = "stories[0].build"
VERIFY = "stories[0].verify"
ANSWER = "Use the existing route table."
BUDGET = Decimal("1.00")
SHA = "a" * 40
ROW: dict[str, Any] = {
    "skill": "dev",
    "prompts": {
        "dispatch": "Run {skill}.",
        "answer": "The operator answered: {answer}",
    },
}


class Recording:
    def __init__(self) -> None:
        self.seen: list[StepContext] = []

    def execute(self, ctx: StepContext) -> StepResult:
        self.seen.append(ctx)
        return StepResult(status="done", gate=ctx.row.gate)


@pytest.fixture
def executor() -> Iterator[Recording]:
    kept = dict(EXECUTORS)
    EXECUTORS.clear()
    recording = Recording()
    register("agent", recording)
    yield recording
    EXECUTORS.clear()
    EXECUTORS.update(kept)


def a_capped_world() -> World:
    """Blocked at half a cent under the budget: no after-step park, a pre-dispatch one."""
    world = a_world(
        "running",
        EPIC_PLAN,
        {BUILD: "running"},
        with_resolved={BUILD: dict(ROW)},
        budget_usd=BUDGET,
        gate_spend_usd=BUDGET - Decimal("0.005"),
    )
    assert budget.check(world.run) is None
    assert budget.exhausted(world.run)
    record(world.ports, world.run, Entry(event="start", actor="machine"))
    return world


def note(
    world: World, event: Any, n: int | None = None, path: str | None = BUILD, **payload: Any
) -> GateRecord:
    """One gate record as `park_run` (a stop, with `n`) or `signal_run` (a signal) writes it."""
    actor = "machine" if n is not None else "operator"
    entry = Entry(event=event, actor=actor, path=path, attempt_n=n, payload=payload)
    return record(world.ports, world.run, entry)


def dispatched(world: World, n: int) -> None:
    an_attempt(world, BUILD, n=n, status="blocked", start_sha=SHA, end_sha=SHA, ended_at=EPOCH)


def stopped_before_starting(world: World, n: int) -> None:
    an_attempt(world, BUILD, n=n, status="error", ended_at=EPOCH)


def resumed(world: World, executor: Recording, event: Any = "budget_raise") -> StepContext:
    ports = WalkPorts(
        writers=world.ports,
        step=StepPorts(git=FakeGit(), clock=FakeClock(EPOCH), work_dir="/work"),
    )
    run_row(ports, world.run.id, world.row(BUILD).seq, event)
    [ctx] = executor.seen
    return ctx


def prompt(ctx: StepContext) -> str:
    """What `agent._planned` composes for a fresh dispatch of this context."""
    return compose_prompt(ctx.with_resolved, resolved_signal(ctx), ctx.previous_attempt)


def test_the_answer_a_pre_dispatch_budget_stop_kept_is_composed_after_the_raise(
    executor: Recording,
) -> None:
    world = a_capped_world()
    dispatched(world, 1)
    note(world, "blocked", n=1)
    answer = note(world, "answer", text=ANSWER, mode="fresh")
    stopped_before_starting(world, 2)
    note(world, "budget", n=2)
    note(world, "budget_raise", budget_usd="2")
    an_attempt(world, BUILD, n=3)

    ctx = resumed(world, executor)

    assert ctx.resume_signal == answer
    assert prompt(ctx) == f"Run dev. The operator answered: {ANSWER}"


def test_answers_kept_through_two_budget_stops_in_a_row_still_arrive(
    executor: Recording,
) -> None:
    world = a_capped_world()
    dispatched(world, 1)
    note(world, "blocked", n=1)
    answer = note(world, "answer", text=ANSWER)
    stopped_before_starting(world, 2)
    note(world, "budget", n=2)
    note(world, "budget_raise", budget_usd="1.001")
    stopped_before_starting(world, 3)
    note(world, "budget", n=3)
    note(world, "budget_raise", budget_usd="2")
    an_attempt(world, BUILD, n=4)

    assert resumed(world, executor).resume_signal == answer


def test_a_raise_over_a_budget_stop_after_a_dispatch_composes_as_today(
    executor: Recording,
) -> None:
    world = a_capped_world()
    dispatched(world, 1)
    note(world, "blocked", n=1)
    note(world, "answer", text=ANSWER)
    dispatched(world, 2)
    note(world, "budget", n=2)
    raised = note(world, "budget_raise", budget_usd="2")
    an_attempt(world, BUILD, n=3)

    ctx = resumed(world, executor)

    assert ctx.resume_signal == raised
    assert prompt(ctx) == "Run dev."


def test_a_raise_over_a_first_dispatch_that_never_started_keeps_the_raise(
    executor: Recording,
) -> None:
    world = a_capped_world()
    stopped_before_starting(world, 1)
    note(world, "budget", n=1)
    raised = note(world, "budget_raise", budget_usd="2")
    an_attempt(world, BUILD, n=2)

    assert resumed(world, executor).resume_signal == raised


def test_a_signal_on_another_row_before_the_stop_is_not_this_rows(
    executor: Recording,
) -> None:
    world = a_capped_world()
    note(world, "answer", path=VERIFY, text=ANSWER)
    stopped_before_starting(world, 1)
    note(world, "budget", n=1)
    raised = note(world, "budget_raise", budget_usd="2")
    an_attempt(world, BUILD, n=2)

    assert resumed(world, executor).resume_signal == raised


def test_a_never_started_attempt_with_no_budget_stop_of_its_own_keeps_the_raise(
    executor: Recording,
) -> None:
    world = a_capped_world()
    note(world, "answer", text=ANSWER)
    stopped_before_starting(world, 1)
    note(world, "budget", path=None)
    raised = note(world, "budget_raise", budget_usd="2")
    an_attempt(world, BUILD, n=2)

    assert resumed(world, executor).resume_signal == raised


def test_a_raise_on_a_row_with_no_attempt_before_this_one_keeps_the_raise(
    executor: Recording,
) -> None:
    world = a_capped_world()
    note(world, "budget", path=VERIFY)
    raised = note(world, "budget_raise", path=VERIFY, budget_usd="2")
    an_attempt(world, BUILD, n=1)

    assert resumed(world, executor).resume_signal == raised
