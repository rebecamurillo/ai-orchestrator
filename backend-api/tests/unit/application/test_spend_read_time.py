"""Each stored `gateway_read.read_at` is the time of its own Gateway call (issue #168, item 2).

Issue #168 (2027-01-02), follow-up of #145: the Gateway is read before the Run's lock, so the
time stamped on the read must be taken when the call returns, not when the lock is acquired.
The clock is moved inside each fake call to stand in for the wait on the lock that follows.
"""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

import pytest

from orchestrator.application.use_cases.spend import (
    SpendPorts,
    record_attempt_spend,
    reread_gateway_for_run,
)
from orchestrator.domain.entities.attempt import Attempt
from orchestrator.domain.entities.run import Run
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.ids import new_id
from orchestrator.domain.ports.gateway import AttemptSpend
from tests.unit.application.metrics_fixed_run import RUN_ID
from tests.unit.application.test_spend_reread import ports_of
from tests.unit.fakes.clock import FakeClock
from tests.unit.fakes.db import FakeUnitOfWork
from tests.unit.fakes.facts import FakeGatewayReadRepository
from tests.unit.fakes.gateway import FakeGateway
from tests.unit.fakes.runs import FakeAttemptRepository, FakeRunRepository, FakeStepRunRepository

T0 = datetime(2026, 1, 1, tzinfo=UTC)
LOCK_WAIT_SECONDS = 60


def _slow_after_each_call(
    monkeypatch: pytest.MonkeyPatch, gateway: FakeGateway, clock: FakeClock
) -> dict[UUID, datetime]:
    """Record the clock at each call's return, then move it as a wait on the lock would."""
    times: dict[UUID, datetime] = {}
    read = gateway.spend_for_attempt

    def slow(run_id: UUID, attempt_id: UUID) -> AttemptSpend:
        spend = read(run_id, attempt_id)
        times[attempt_id] = clock.now()
        clock.advance(LOCK_WAIT_SECONDS)
        return spend

    monkeypatch.setattr(gateway, "spend_for_attempt", slow)
    return times


def test_record_attempt_spend_stamps_the_read_with_the_time_of_the_gateway_call(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    run = Run(
        id=new_id(),
        project_id=new_id(),
        repository_id=new_id(),
        template_name="epic",
        template_version=1,
        status="running",
        budget_usd=Decimal("100"),
        created_at=T0,
    )
    row = StepRun(
        id=new_id(),
        run_id=run.id,
        seq=0,
        path="stories[0].build",
        label="build",
        kind="agent",
        gate="liveness",
        status="running",
    )
    attempt = Attempt(id=new_id(), run_id=run.id, step_run_id=row.id, n=1, status="running")
    gateway, clock, reads = FakeGateway(), FakeClock(T0), FakeGatewayReadRepository()
    times = _slow_after_each_call(monkeypatch, gateway, clock)
    ports = SpendPorts(
        gateway=gateway,
        runs=FakeRunRepository([run]),
        steps=FakeStepRunRepository([row]),
        attempts=FakeAttemptRepository([attempt]),
        gateway_reads=reads,
        clock=clock,
        uow=FakeUnitOfWork(),
    )

    record_attempt_spend(ports, run, attempt, None, locked=True)

    assert times == {attempt.id: T0}
    assert [read.read_at for read, _ in reads.reads] == [T0]


def test_reread_gateway_for_run_stamps_each_read_with_the_time_of_its_own_call(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    gateway = FakeGateway()
    ports, _ = ports_of(gateway)
    assert isinstance(ports.clock, FakeClock)
    times = _slow_after_each_call(monkeypatch, gateway, ports.clock)

    reread_gateway_for_run(ports, RUN_ID, "recalculation")

    stored = {
        read.attempt_id: read.read_at
        for read, _ in ports.gateway_reads.reads  # type: ignore[attr-defined]
        if read.trigger == "recalculation"
    }
    assert times
    assert stored == times
