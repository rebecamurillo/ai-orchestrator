"""`RunStatusReader` over the database: one short session per read, closed at once.

Its own session, like `environment.py`'s, so a read made from inside a long engine step sees
the status `signal_run` committed meanwhile (a cancel), and holds no connection between polls.
"""

from __future__ import annotations

from uuid import UUID

from orchestrator.infrastructure.db.repositories import SQLAlchemyRunRepository
from orchestrator.infrastructure.db.writers import SessionFactory


class DbRunStatus:
    def __init__(self, session_factory: SessionFactory) -> None:
        self._session_factory = session_factory

    def status(self, run_id: UUID) -> str | None:
        session = self._session_factory()
        try:
            run = SQLAlchemyRunRepository(session).get(run_id)
            return None if run is None else str(run.status)
        finally:
            session.close()
