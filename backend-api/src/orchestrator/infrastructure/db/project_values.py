"""The values of a Run's Project variables, as the literal strings a log might contain.

Every project variable is treated as secret (AD-34), so a log read back for a Run is redacted
against these as well as against the instance's own credentials (issue #157). A session of
its own, closed after the two reads, as `read_run_environment` opens one.

A missing Run or Project, or a Project with no variables, answers `()` and builds no key:
`FernetCrypto` refuses the contract's placeholder key at construction, and a read of such a
Run must not depend on the key being real.
"""

from __future__ import annotations

from collections.abc import Callable
from functools import partial
from uuid import UUID

from sqlalchemy.orm import Session

from orchestrator.domain.ports.crypto import Crypto
from orchestrator.domain.ports.repositories import ProjectRepository, RunRepository
from orchestrator.infrastructure.crypto.fernet import FernetCrypto
from orchestrator.infrastructure.db.repositories import (
    SQLAlchemyProjectRepository,
    SQLAlchemyRunRepository,
)
from orchestrator.infrastructure.db.writers import SessionFactory
from orchestrator.infrastructure.settings import Settings

Runs = Callable[[Session], RunRepository]
Projects = Callable[[Session], ProjectRepository]


def read_project_values(
    session_factory: SessionFactory,
    run_id: UUID,
    crypto: Callable[[], Crypto],
    *,
    runs: Runs = SQLAlchemyRunRepository,
    projects: Projects = SQLAlchemyProjectRepository,
) -> tuple[str, ...]:
    """The decrypted, non-blank values of the Project `run_id` belongs to.

    A value that cannot be decrypted raises `DecryptionError`, whose message names no value:
    the log read fails rather than returning text that was not redacted."""
    session = session_factory()
    try:
        run = runs(session).get(run_id)
        if run is None:
            return ()
        project = projects(session).get(run.project_id)
        if project is None or not project.env_vars_enc:
            return ()
        decrypt = crypto()
        values = (decrypt.decrypt(entry.value_enc) for entry in project.env_vars_enc)
        return tuple(value for value in values if value)
    finally:
        session.close()


def project_log_values(
    session_factory: SessionFactory,
    settings: Settings,
    *,
    runs: Runs = SQLAlchemyRunRepository,
    projects: Projects = SQLAlchemyProjectRepository,
) -> Callable[[UUID], tuple[str, ...]]:
    """`run_id → its Project's values`, resolved on every call: a value the Operator adds
    mid-Run is redacted from the next read on."""
    crypto = partial(FernetCrypto, settings.orchestrator_secret_key.get_secret_value())
    return partial(
        read_project_values, session_factory, crypto=crypto, runs=runs, projects=projects
    )
