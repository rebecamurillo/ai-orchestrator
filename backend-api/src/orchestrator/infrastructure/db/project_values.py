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

from orchestrator.domain.ports.crypto import Crypto
from orchestrator.infrastructure.crypto.fernet import FernetCrypto
from orchestrator.infrastructure.db.repositories import (
    SQLAlchemyProjectRepository,
    SQLAlchemyRunRepository,
)
from orchestrator.infrastructure.db.writers import SessionFactory
from orchestrator.infrastructure.settings import Settings


def read_project_values(
    session_factory: SessionFactory, run_id: UUID, crypto: Callable[[], Crypto]
) -> tuple[str, ...]:
    """The decrypted, non-blank values of the Project `run_id` belongs to."""
    session = session_factory()
    try:
        run = SQLAlchemyRunRepository(session).get(run_id)
        if run is None:
            return ()
        project = SQLAlchemyProjectRepository(session).get(run.project_id)
        if project is None or not project.env_vars_enc:
            return ()
        decrypt = crypto()
        values = (decrypt.decrypt(entry.value_enc) for entry in project.env_vars_enc)
        return tuple(value for value in values if value)
    finally:
        session.close()


def project_log_values(
    session_factory: SessionFactory, settings: Settings
) -> Callable[[UUID], tuple[str, ...]]:
    """`run_id → its Project's values`, resolved on every call: a value the Operator adds
    mid-Run is redacted from the next read on."""
    crypto = partial(FernetCrypto, settings.orchestrator_secret_key.get_secret_value())
    return partial(read_project_values, session_factory, crypto=crypto)
