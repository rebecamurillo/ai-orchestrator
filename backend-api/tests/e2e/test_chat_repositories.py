"""The three chat claims answer on a real Postgres — what the recording sessions cannot settle.

`SQLAlchemyChatThreadRepository.add`, `SQLAlchemyChatNoticeRepository.add` and `add_build`
are each one `INSERT … ON CONFLICT DO NOTHING`, and the job that posts a thread or a notice
only goes on when the claim answers `True`. On 1.0.0-beta.10 (Postgres 18, psycopg 3.3.5,
SQLAlchemy 2.0.52) the driver reported `rowcount` -1 for a row it had written, so every claim
answered `False` and nothing was ever posted; the unit suite, which hands the adapter a
`rowcount` it chose, passed throughout. Each claim here is made through the adapter against
the migrated schema, committed, read back in a fresh session, then made a second time.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime
from typing import Any
from uuid import uuid4

import pytest
from sqlalchemy.orm import Session

from orchestrator.domain.entities.chat_thread import ChatBuildNotice, ChatNotice, ChatThread
from orchestrator.domain.entities.gate_record import GateRecord
from orchestrator.domain.entities.project import Project
from orchestrator.domain.entities.repository import CloneCheck, Repository
from orchestrator.domain.entities.run import Run
from orchestrator.domain.entities.template import TemplateRef
from orchestrator.domain.ids import new_id
from orchestrator.infrastructure.db import (
    ChatBuildNoticeRow,
    ChatNoticeRow,
    SQLAlchemyChatNoticeRepository,
    SQLAlchemyChatThreadRepository,
    SQLAlchemyGateRecordRepository,
    SQLAlchemyProjectRepository,
    SQLAlchemyRepositoryRepository,
    SQLAlchemyRunRepository,
    create_engine_from,
    create_session_factory,
)
from orchestrator.infrastructure.settings import Settings

AT = datetime(2026, 12, 20, 9, 0, tzinfo=UTC)
PARK_SEQ = 3


@pytest.fixture(scope="module")
def sessions(stack: str) -> Iterator[Any]:
    engine = create_engine_from(Settings())
    try:
        yield create_session_factory(engine)
    finally:
        engine.dispose()


def a_run(sessions: Any) -> tuple[Run, GateRecord]:
    """A committed, finished Run on its own Project and Repository, with one `senior_accept`
    record."""
    unique = uuid4()
    project = Project(
        id=new_id(),
        slug=f"e2e-chat-{unique}",
        name=f"e2e chat claims {unique}",
        context_text="",
        context_paths=(),
        env_vars_enc=(),
        log_prompt_content=False,
        created_at=AT,
        updated_at=AT,
    )
    repository = Repository(
        id=new_id(),
        project_id=project.id,
        slug=f"e2e-chat-repo-{unique}",
        url=f"https://example.invalid/{unique}.git",
        default_branch="main",
        install_command="make install",
        quality_gate_command="make lint test",
        unit_test_command="make test",
        test_globs=(),
        package_manager="uv",
        clone_check=CloneCheck.pending(),
        created_at=AT,
        updated_at=AT,
    )
    run = Run(
        id=new_id(),
        project_id=project.id,
        repository_id=repository.id,
        template_name="story",
        template_version=1,
        pinned_versions=(TemplateRef(name="story", version=1),),
        inputs={},
        # Terminal, so this Run never counts against the instance's active-run cap that
        # other e2e modules' Runs are created under; no claim reads the Run's status.
        status="done",
        budget_usd=None,
        park_seq=PARK_SEQ,
        created_at=AT,
        started_at=AT,
        ended_at=AT,
    )
    record = GateRecord(
        id=new_id(),
        run_id=run.id,
        at=AT,
        path="steps[1]",
        event="senior_accept",
        actor="machine",
        text="accepted",
    )
    session: Session = sessions()
    try:
        SQLAlchemyProjectRepository(session).add(project)
        SQLAlchemyRepositoryRepository(session).add(repository)
        SQLAlchemyRunRepository(session).add(run)
        SQLAlchemyGateRecordRepository(session).add(record)
        session.commit()
    finally:
        session.close()
    return run, record


def a_thread(run: Run) -> ChatThread:
    return ChatThread(
        id=new_id(),
        run_id=run.id,
        park_seq=PARK_SEQ,
        park_kind="blocked",
        provider="mattermost",
        channel_id="c1",
        ref=None,
        cursor=None,
        state="posting",
        error=None,
        last_reminded_at=None,
        created_at=AT,
        updated_at=AT,
    )


def claim(sessions: Any, make: Any) -> bool:
    """Make one claim in its own session and commit it, as the job does."""
    session: Session = sessions()
    try:
        answered = bool(make(session))
        session.commit()
    finally:
        session.close()
    return answered


def read(sessions: Any, look: Any) -> Any:
    session: Session = sessions()
    try:
        return look(session)
    finally:
        session.close()


def test_a_thread_claim_answers_true_once_and_false_for_the_same_stop(sessions: Any) -> None:
    run, _ = a_run(sessions)
    first = a_thread(run)

    assert claim(sessions, lambda s: SQLAlchemyChatThreadRepository(s).add(first)) is True
    stored = read(sessions, lambda s: SQLAlchemyChatThreadRepository(s).get(first.id))
    assert stored == first

    second = a_thread(run)
    assert claim(sessions, lambda s: SQLAlchemyChatThreadRepository(s).add(second)) is False
    by_stop = read(
        sessions, lambda s: SQLAlchemyChatThreadRepository(s).get_by_stop(run.id, PARK_SEQ)
    )
    assert by_stop == first
    assert read(sessions, lambda s: SQLAlchemyChatThreadRepository(s).get(second.id)) is None


def test_a_notice_claim_answers_true_once_and_false_for_the_same_record(sessions: Any) -> None:
    run, record = a_run(sessions)
    notice = ChatNotice(gate_record_id=record.id, run_id=run.id, created_at=AT)

    assert claim(sessions, lambda s: SQLAlchemyChatNoticeRepository(s).add(notice)) is True
    row = read(sessions, lambda s: s.get(ChatNoticeRow, record.id))
    assert row is not None
    assert row.run_id == run.id

    assert claim(sessions, lambda s: SQLAlchemyChatNoticeRepository(s).add(notice)) is False
    unposted = read(
        sessions, lambda s: SQLAlchemyChatNoticeRepository(s).unposted_accepts(run.project_id, AT)
    )
    assert unposted == []


def test_a_build_claim_answers_true_once_and_false_for_the_same_run(sessions: Any) -> None:
    run, _ = a_run(sessions)
    notice = ChatBuildNotice(run_id=run.id, created_at=AT)

    assert claim(sessions, lambda s: SQLAlchemyChatNoticeRepository(s).add_build(notice)) is True
    row = read(sessions, lambda s: s.get(ChatBuildNoticeRow, run.id))
    assert row is not None
    assert row.created_at == AT

    assert claim(sessions, lambda s: SQLAlchemyChatNoticeRepository(s).add_build(notice)) is False
