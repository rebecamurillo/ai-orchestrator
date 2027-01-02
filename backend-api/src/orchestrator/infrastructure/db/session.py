"""The session factory the unit of work opens sessions from.

`expire_on_commit=False` because a use case commonly commits and then returns the entity it
just wrote; with expiry on, every attribute read after the commit would issue a fresh
`SELECT` against a connection the unit of work is about to release.
"""

from __future__ import annotations

from collections.abc import Sequence

from sqlalchemy import Engine
from sqlalchemy.orm import Session, sessionmaker

from orchestrator.infrastructure.db.secret_scrub import scrub_instance_secrets


def create_session_factory(engine: Engine, secrets: Sequence[str] = ()) -> sessionmaker[Session]:
    """Build the process-wide session factory bound to `engine`, whose sessions remove
    `secrets` from agent-written columns on flush (`secret_scrub`)."""
    factory = sessionmaker(bind=engine, expire_on_commit=False)
    scrub_instance_secrets(factory, secrets)
    return factory
