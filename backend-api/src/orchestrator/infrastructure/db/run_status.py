"""`RunStatusReader` over the database: one short session per read, closed at once.

Its own session, like `environment.py`'s, so a read made from inside a long engine step sees
the status `signal_run` committed meanwhile (a cancel), and holds no connection between polls.
A database that does not answer is `RunStatusUnreadable`, named by the error's class only: an
error message can carry the connection string.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy.exc import SQLAlchemyError

from orchestrator.domain.ports.run_status import RunStatusUnreadable
from orchestrator.infrastructure.db.repositories import SQLAlchemyRunRepository
from orchestrator.infrastructure.db.writers import SessionFactory


class DbRunStatus:
    def __init__(self, session_factory: SessionFactory) -> None:
        self._session_factory = session_factory

    def status(self, run_id: UUID) -> str | None:
        try:
            session = self._session_factory()
            try:
                run = SQLAlchemyRunRepository(session).get(run_id)
                return None if run is None else str(run.status)
            finally:
                session.close()
        except (SQLAlchemyError, OSError) as error:
            raise RunStatusUnreadable(type(error).__name__) from None
