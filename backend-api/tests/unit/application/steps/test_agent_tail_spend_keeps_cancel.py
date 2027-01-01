"""Issue #143 (2027-01-01): a `cancel` that `signal_run` commits while an agent attempt runs
survives the walker's spend write. The walker's step context holds the Run as it was read
before the attempt (`running`); the spend write adds its columns to the Run as it is stored
now, never writes that earlier copy back (AD-8: a terminal Run status is never left).

Both walker call sites are covered: `agent_tail.record_spend` (the agent's own attempt) and
`agent_consult_senior.dispatch` (the senior's attempt of a consult).
"""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
from pathlib import Path

from orchestrator.application.steps import agent_consult_senior, agent_tail
from orchestrator.application.steps.context import require_run
from orchestrator.domain.ports.harness import HarnessResult, HarnessUsage
from tests.unit.application.consult_fixtures import a_consult_world
from tests.unit.application.steps.agent_budget_fixtures import spend, with_spend
from tests.unit.application.steps.agent_fixtures import WORKTREE, World
from tests.unit.application.steps.agent_tail_fixtures import SESSION_ID, a_tail_world
from tests.unit.fakes.clock import EPOCH
from tests.unit.fakes.gateway import FakeGateway
from tests.unit.fakes.runs import FakeRunRepository

CANCELLED_AT = EPOCH + timedelta(minutes=7)
LOG_PATH = Path("/work/logs/003-1.log")
PRICED = "1.25"


def stored_runs(world: World) -> FakeRunRepository:
    """The Run repository behind the world's spend scope, the one the spend write updates."""
    assert world.ctx.ports.spend_writes is not None
    with world.ctx.ports.spend_writes() as spend_ports:
        runs = spend_ports.runs
    assert isinstance(runs, FakeRunRepository)
    return runs


def cancel_in(runs: FakeRunRepository, world: World) -> None:
    """What `signal_run`'s `cancel` commits while the harness process still runs."""
    runs.runs[world.run.id] = runs.runs[world.run.id].model_copy(
        update={"status": "cancelled", "ended_at": CANCELLED_AT}
    )


def test_the_agent_attempts_spend_write_keeps_a_cancel_committed_while_it_ran() -> None:
    gateway = FakeGateway()
    world = with_spend(a_tail_world(), gateway=gateway)
    gateway.script(world.run.id, world.attempt.id, spend(PRICED))
    runs = stored_runs(world)
    assert require_run(world.ctx).status == "running"
    cancel_in(runs, world)
    result = HarnessResult(
        session_id=SESSION_ID,
        exit_code=0,
        log_path=LOG_PATH,
        usage=HarnessUsage(tokens_in=1, tokens_out=1, cost_usd=None),
    )

    agent_tail.record_spend(world.ctx, world.attempt, result)

    stored = runs.runs[world.run.id]
    assert stored.status == "cancelled" and stored.ended_at == CANCELLED_AT
    assert stored.spend_usd == Decimal(PRICED)


def test_the_senior_attempts_spend_write_keeps_a_cancel_committed_while_it_ran() -> None:
    gateway = FakeGateway()
    world = with_spend(a_consult_world(), gateway=gateway)
    gateway.script(world.run.id, world.attempt.id, spend(PRICED))
    runs = stored_runs(world)
    assert require_run(world.ctx).status == "running"
    world.harness.on_wait = lambda: cancel_in(runs, world)
    senior = agent_consult_senior.Senior(
        harness=world.harness,
        started=world.attempt,
        prompt="Review it.",
        tree=Path(WORKTREE),
        block={"timeout_min": 5},
    )

    agent_consult_senior.dispatch(world.ctx, senior)

    stored = runs.runs[world.run.id]
    assert stored.status == "cancelled" and stored.ended_at == CANCELLED_AT
    assert stored.spend_usd == Decimal(PRICED)
