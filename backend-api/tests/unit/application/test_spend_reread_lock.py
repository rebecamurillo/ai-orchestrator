"""`reread_gateway_for_run` makes no Gateway call while it holds the Run's lock (issue #145).

Decision 2027-01-01 (the lead, on #145): read the Gateway for every harness attempt first,
with no unit of work open and no `get_for_update` taken; then lock, recompute and write.
"""

from __future__ import annotations

import pytest

from orchestrator.application.use_cases.spend import reread_gateway_for_run
from orchestrator.domain.ports.gateway import AttemptSpend
from tests.unit.application.metrics_fixed_run import RUN_ID
from tests.unit.application.test_spend_reread import ports_of
from tests.unit.fakes.gateway import FakeGateway


def test_no_gateway_call_is_made_while_the_runs_lock_is_held(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    gateway = FakeGateway()
    ports, uow = ports_of(gateway)
    locked_during_gateway_calls: list[bool] = []
    read = gateway.spend_for_attempt

    def spy(run_id: object, attempt_id: object) -> AttemptSpend:
        locked = ("get_for_update", RUN_ID) in ports.runs.calls or uow.is_open
        locked_during_gateway_calls.append(locked)
        return read(run_id, attempt_id)  # type: ignore[arg-type]

    monkeypatch.setattr(gateway, "spend_for_attempt", spy)

    reread_gateway_for_run(ports, RUN_ID, "recalculation")

    assert locked_during_gateway_calls
    assert not any(locked_during_gateway_calls)
    assert ("get_for_update", RUN_ID) in ports.runs.calls
    assert uow.committed
