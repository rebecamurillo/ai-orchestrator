"""Each `gateway_read.read_at` is the time its Gateway call returned (issue #172, item 2).

Issue #172 (2027-01-02), follow-up of #168: the figure is known when the call returns, so the
stamp is taken then, not when the call starts. A slow read that started first and returned last
holds the fresher figure, and must sort newest and be the one the Run's figures use.
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import UTC, datetime, timedelta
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
CALL_SECONDS = 7


def _a_running_attempt() -> tuple[Run, StepRun, Attempt]:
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
    return run, row, attempt


def _spend_ports(run: Run, row: StepRun, attempt: Attempt, gateway: FakeGateway) -> SpendPorts:
    return SpendPorts(
        gateway=gateway,
        runs=FakeRunRepository([run]),
        steps=FakeStepRunRepository([row]),
        attempts=FakeAttemptRepository([attempt]),
        gateway_reads=FakeGatewayReadRepository(),
        clock=FakeClock(T0),
        uow=FakeUnitOfWork(),
    )


def _slow_calls(
    monkeypatch: pytest.MonkeyPatch, gateway: FakeGateway, clock: FakeClock
) -> dict[UUID, datetime]:
    """Each call takes `CALL_SECONDS`; record the clock at the moment it returns."""
    returned: dict[UUID, datetime] = {}
    read = gateway.spend_for_attempt

    def slow(run_id: UUID, attempt_id: UUID) -> AttemptSpend:
        clock.advance(CALL_SECONDS)
        spend = read(run_id, attempt_id)
        returned[attempt_id] = clock.now()
        return spend

    monkeypatch.setattr(gateway, "spend_for_attempt", slow)
    return returned


def _settled(usd: str) -> AttemptSpend:
    return AttemptSpend(
        usd=Decimal(usd), tokens_in=1, tokens_out=1, by_model=(), calls=1, provisional=False
    )


def test_record_attempt_spend_stamps_the_read_with_the_time_the_call_returned(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    run, row, attempt = _a_running_attempt()
    gateway = FakeGateway()
    ports = _spend_ports(run, row, attempt, gateway)
    assert isinstance(ports.clock, FakeClock)
    returned = _slow_calls(monkeypatch, gateway, ports.clock)

    record_attempt_spend(ports, run, attempt, None, locked=True)

    assert returned == {attempt.id: T0 + timedelta(seconds=CALL_SECONDS)}
    reads = ports.gateway_reads.reads  # type: ignore[attr-defined]
    assert [read.read_at for read, _ in reads] == [T0 + timedelta(seconds=CALL_SECONDS)]


def test_reread_gateway_for_run_stamps_each_read_with_the_time_its_own_call_returned(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    gateway = FakeGateway()
    ports, _ = ports_of(gateway)
    assert isinstance(ports.clock, FakeClock)
    returned = _slow_calls(monkeypatch, gateway, ports.clock)

    reread_gateway_for_run(ports, RUN_ID, "recalculation")

    stored = {
        read.attempt_id: read.read_at
        for read, _ in ports.gateway_reads.reads  # type: ignore[attr-defined]
        if read.trigger == "recalculation"
    }
    assert returned
    assert stored == returned


def test_a_read_that_started_first_and_returned_last_is_the_newest_and_sets_the_figure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    run, row, attempt = _a_running_attempt()
    gateway = FakeGateway()
    ports = _spend_ports(run, row, attempt, gateway)
    clock = ports.clock
    assert isinstance(clock, FakeClock)
    read = gateway.spend_for_attempt
    answers: list[Callable[[], AttemptSpend]] = []

    def first_read() -> AttemptSpend:
        # A starts at T0; while it waits, B starts, returns and commits with the older figure
        clock.advance(10)
        answers.append(second_read)
        record_attempt_spend(ports, run, attempt, None, locked=True)
        clock.advance(10)
        return _settled("2.00")

    def second_read() -> AttemptSpend:
        clock.advance(5)
        return _settled("1.00")

    answers.append(first_read)

    def overlapping(run_id: UUID, attempt_id: UUID) -> AttemptSpend:
        read(run_id, attempt_id)
        return answers.pop()()

    monkeypatch.setattr(gateway, "spend_for_attempt", overlapping)

    record_attempt_spend(ports, run, attempt, None, locked=True)

    newest = ports.gateway_reads.list_for_attempt(attempt.id)
    assert [r.usd for r in newest] == [Decimal("2.00"), Decimal("1.00")]
    stored = ports.runs.get(run.id)
    assert stored is not None
    assert stored.gateway_spend_usd == Decimal("2.00")
