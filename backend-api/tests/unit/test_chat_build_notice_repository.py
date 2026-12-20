"""The `chat_build_notice` claim table, migration 0050 and the notice adapter's three build
methods, without a database (owner approval, 2026-12-17/18). Statements are compiled for
PostgreSQL, as `test_chat_repository_adapter.py` does for the senior-accept claims."""

from __future__ import annotations

import importlib.util
from datetime import UTC, datetime
from types import ModuleType, SimpleNamespace
from typing import Any
from uuid import UUID

import pytest
from sqlalchemy.dialects import postgresql

from orchestrator.domain.entities.chat_thread import ChatBuildNotice
from orchestrator.domain.ids import new_id
from orchestrator.infrastructure.db import Base, ChatBuildNoticeRow, SQLAlchemyChatNoticeRepository
from orchestrator.infrastructure.db.models.run import RunRow
from orchestrator.infrastructure.db.repositories.runs import row_values
from tests.unit.conftest import REPO_ROOT
from tests.unit.fakes.chat_world import World

AT = datetime(2026, 12, 18, 9, 0, tzinfo=UTC)
BUILDS = Base.metadata.tables["chat_build_notice"]
MIGRATION = REPO_ROOT / "backend-api" / "alembic" / "versions" / "0050_chat_build_notice.py"


class RecordingSession:
    """An insert returns one row when `written`, none otherwise, with `rowcount` -1 as psycopg
    3 reported on 1.0.0-beta.10 (operator fix, 2026-12-20, chat claims never posted)."""

    def __init__(self, written: bool = True, rows: list[Any] | None = None) -> None:
        self.executed: list[Any] = []
        self.written = written
        self.rows = rows or []

    def execute(self, statement: Any) -> SimpleNamespace:
        self.executed.append(statement)
        row = (new_id(),) if self.written else None
        return SimpleNamespace(rowcount=-1, first=lambda: row)

    def scalars(self, statement: Any) -> SimpleNamespace:
        self.executed.append(statement)
        return SimpleNamespace(all=lambda: list(self.rows))


def sql(statement: Any) -> tuple[str, dict[str, Any]]:
    compiled = statement.compile(dialect=postgresql.dialect())
    return " ".join(str(compiled).split()), dict(compiled.params)


def notices(session: RecordingSession) -> SQLAlchemyChatNoticeRepository:
    return SQLAlchemyChatNoticeRepository(session)  # type: ignore[arg-type]


class RecordingOp:
    def __init__(self) -> None:
        self.calls: list[tuple[str, tuple[Any, ...], dict[str, Any]]] = []

    def __getattr__(self, name: str) -> Any:
        def record(*args: Any, **kwargs: Any) -> Any:
            self.calls.append((name, args, kwargs))

        return record


def load_migration() -> ModuleType:
    spec = importlib.util.spec_from_file_location("migration_0050", MIGRATION)
    assert spec is not None
    assert spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def test_the_table_is_a_claim_row_on_its_run() -> None:
    assert set(BUILDS.columns.keys()) == {"run_id", "created_at", "error"}
    assert {name for name, column in BUILDS.columns.items() if column.nullable} == {"error"}
    assert [column.name for column in BUILDS.primary_key.columns] == ["run_id"]
    (run_key,) = BUILDS.columns["run_id"].foreign_keys
    assert (run_key.target_fullname, run_key.ondelete) == ("run.id", "CASCADE")


def test_the_migration_follows_0049_and_creates_the_table_as_the_model_declares_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    module = load_migration()
    recorder = RecordingOp()
    monkeypatch.setattr(module, "op", recorder)

    module.upgrade()
    module.downgrade()

    assert (module.revision, module.down_revision) == (
        "0050_chat_build_notice",
        "0049_attempt_verdict",
    )
    (create, drop) = recorder.calls
    assert create[0] == "create_table"
    assert create[1][0] == "chat_build_notice"
    columns = {arg.name: arg for arg in create[1][1:] if hasattr(arg, "nullable")}
    assert {name: column.nullable for name, column in columns.items()} == {
        name: column.nullable for name, column in BUILDS.columns.items()
    }
    assert "CASCADE" in repr(create[1])
    assert (drop[0], drop[1]) == ("drop_table", ("chat_build_notice",))


def test_a_build_claim_is_one_insert_that_does_nothing_on_conflict() -> None:
    # Revised 2026-12-20 (operator fix, chat claims never posted): the insert returns its key.
    session = RecordingSession(written=True)
    notice = ChatBuildNotice(run_id=new_id(), created_at=AT)

    assert notices(session).add_build(notice) is True
    assert notices(RecordingSession(written=False)).add_build(notice) is False

    text, params = sql(session.executed[0])
    assert text.startswith("INSERT INTO chat_build_notice ")
    assert text.endswith("ON CONFLICT DO NOTHING RETURNING chat_build_notice.run_id")
    assert params == {"run_id": notice.run_id, "created_at": AT, "error": None}


def test_unposted_builds_is_an_anti_join_on_the_projects_started_live_initiative_runs() -> None:
    world = World()
    run = world.add_run(
        initiative_id=new_id(), initiative_round=1, initiative_position=1, started_at=AT
    )
    row = RunRow(**row_values(run))
    session = RecordingSession(rows=[row])
    project_id = UUID(int=9)

    found = notices(session).unposted_builds(project_id, AT)

    assert [r.id for r in found] == [run.id]
    text, params = sql(session.executed[0])
    assert "run.project_id = " in text
    assert "run.initiative_id IS NOT NULL" in text
    assert "run.started_at >= " in text
    assert "run.status IN " in text
    assert (
        "NOT (EXISTS (SELECT * FROM chat_build_notice WHERE chat_build_notice.run_id = run.id))"
    ) in text
    assert text.endswith("ORDER BY run.started_at, run.id")
    assert project_id in params.values()
    assert AT in params.values()


def test_set_build_error_updates_the_claim_row() -> None:
    session = RecordingSession()
    run_id = new_id()

    notices(session).set_build_error(run_id, "403 ***")

    text, params = sql(session.executed[0])
    assert text.startswith("UPDATE chat_build_notice SET error=")
    assert "WHERE chat_build_notice.run_id = " in text
    assert set(params.values()) == {"403 ***", run_id}


def test_the_row_model_is_exported() -> None:
    assert ChatBuildNoticeRow.__tablename__ == "chat_build_notice"


def test_the_fake_keeps_the_error_of_a_claimed_run_only() -> None:
    world = World()
    run_id = new_id()
    world.notices.set_build_error(run_id, "lost")
    assert world.notices.builds == {}

    world.notices.add_build(ChatBuildNotice(run_id=run_id, created_at=AT))
    assert world.notices.add_build(ChatBuildNotice(run_id=run_id, created_at=AT)) is False
    world.notices.set_build_error(run_id, "403")

    assert world.notices.builds[run_id].error == "403"
