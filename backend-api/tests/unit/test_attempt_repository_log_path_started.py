"""`mark_started` writes `log_path` (issue #89 A10d, 2026-12-23): the harness streams into
the file from its first line, so the start half names it and the log reads live."""

from __future__ import annotations

from orchestrator.domain.ids import new_id
from orchestrator.infrastructure.db.models.run import AttemptRow
from orchestrator.infrastructure.db.repositories.attempts import (
    FINISHED_COLUMNS,
    STARTED_COLUMNS,
    SQLAlchemyAttemptRepository,
    row_values,
)
from tests.unit.test_run_entities import an_attempt
from tests.unit.test_run_repository_adapter import RecordingSession

LOG = "/work/logs/run/003-1.log"


def test_both_halves_write_the_log_path() -> None:
    assert "log_path" in STARTED_COLUMNS
    assert "log_path" in FINISHED_COLUMNS


def test_mark_started_stores_the_path_on_the_row() -> None:
    attempt = an_attempt(id=new_id())
    row = AttemptRow(**row_values(attempt))
    session = RecordingSession(rows={attempt.id: row})

    SQLAlchemyAttemptRepository(session).mark_started(  # type: ignore[arg-type]
        attempt.model_copy(update={"log_path": LOG})
    )

    assert row.log_path == LOG
