"""`domain/ports/run_status.py`, its fake, and `infrastructure/db/run_status.py` (review fix
round of the issue workflows, 2026-12-25: a cancel must reach `pr.merge`'s checks wait)."""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest

from orchestrator.domain.ids import new_id
from orchestrator.domain.ports.run_status import RunStatusReader
from orchestrator.infrastructure.db import run_status as module
from orchestrator.infrastructure.db.run_status import DbRunStatus
from tests.unit.fakes.run_status import FakeRunStatus


class RecordingSession:
    def __init__(self) -> None:
        self.closed = 0

    def close(self) -> None:
        self.closed += 1


class Stored:
    def __init__(self, status: str) -> None:
        self.status = status


def test_the_fake_and_the_adapter_satisfy_the_port() -> None:
    assert isinstance(FakeRunStatus(), RunStatusReader)
    assert isinstance(DbRunStatus(RecordingSession), RunStatusReader)


def test_the_fake_reads_its_answers_in_order_and_repeats_the_last() -> None:
    fake = FakeRunStatus(["running", "cancelled"])
    run_id = new_id()

    assert [fake.status(run_id) for _ in range(3)] == ["running", "cancelled", "cancelled"]
    assert fake.asked == [run_id] * 3


@pytest.mark.parametrize(("stored", "expected"), [(Stored("cancelled"), "cancelled"), (None, None)])
def test_the_adapter_reads_one_run_in_a_session_it_closes(
    monkeypatch: pytest.MonkeyPatch, stored: object, expected: str | None
) -> None:
    session = RecordingSession()
    asked: list[UUID] = []

    class Runs:
        def __init__(self, given: Any) -> None:
            assert given is session

        def get(self, run_id: UUID) -> object:
            asked.append(run_id)
            return stored

    monkeypatch.setattr(module, "SQLAlchemyRunRepository", Runs)
    run_id = new_id()

    assert DbRunStatus(lambda: session).status(run_id) == expected  # type: ignore[arg-type]
    assert asked == [run_id]
    assert session.closed == 1
