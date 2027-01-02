"""`infrastructure/db/project_values.py`: a Run's Project values for log redaction (#157; AD-34).

The repositories are the shared fakes, handed in through the same keywords the composition
roots leave at their SQLAlchemy defaults.
"""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path
from uuid import UUID

import pytest

from orchestrator.domain.entities.project import EncryptedEnvVar, Project
from orchestrator.domain.entities.run import Run
from orchestrator.domain.ids import new_id
from orchestrator.domain.ports.crypto import DecryptionError
from orchestrator.infrastructure.db import project_values as module
from orchestrator.infrastructure.db.project_values import project_log_values, read_project_values
from orchestrator.infrastructure.process.logs import RealLogReader
from orchestrator.infrastructure.settings import Settings
from tests.unit.fakes.crypto import FakeCrypto
from tests.unit.fakes.projects import FakeProjectRepository
from tests.unit.fakes.runs import FakeRunRepository

NOW = datetime(2027, 1, 1, tzinfo=UTC)
VALUE = "proj-value-157"


class RecordingSession:
    def __init__(self) -> None:
        self.closed = 0

    def close(self) -> None:
        self.closed += 1


def a_project(variables: tuple[EncryptedEnvVar, ...] = ()) -> Project:
    return Project(
        id=new_id(),
        name="Demo",
        slug="demo",
        context_text="",
        context_paths=(),
        env_vars_enc=variables,
        log_prompt_content=False,
        created_at=NOW,
        updated_at=NOW,
    )


def a_run(project_id: UUID) -> Run:
    return Run(
        id=new_id(),
        project_id=project_id,
        repository_id=new_id(),
        template_name="demo",
        template_version=1,
        status="running",
        budget_usd=0,
        created_at=NOW,
    )


class Store:
    """The two shared fakes, as the factories `read_project_values` takes."""

    def __init__(self, run: Run | None = None, project: Project | None = None) -> None:
        self.run_repository = FakeRunRepository([run] if run is not None else [])
        self.project_repository = FakeProjectRepository([project] if project is not None else [])
        self.sessions: list[object] = []

    def runs(self, session: object) -> FakeRunRepository:
        self.sessions.append(session)
        return self.run_repository

    def projects(self, _session: object) -> FakeProjectRepository:
        return self.project_repository


def refuse() -> FakeCrypto:
    raise AssertionError("no key is built for a Run with nothing to decrypt")


def test_the_projects_decrypted_values_are_returned() -> None:
    crypto = FakeCrypto()
    project = a_project(
        (
            EncryptedEnvVar(name="API_KEY", value_enc=crypto.encrypt(VALUE)),
            EncryptedEnvVar(name="EMPTY", value_enc=crypto.encrypt("")),
        )
    )
    run = a_run(project.id)
    store = Store(run, project)
    session = RecordingSession()

    found = read_project_values(
        lambda: session, run.id, lambda: crypto, runs=store.runs, projects=store.projects
    )

    assert found == (VALUE,)
    assert session.closed == 1
    assert store.sessions == [session]


@pytest.mark.parametrize("case", ["no run", "no project", "no variables"])
def test_nothing_to_redact_answers_empty_and_builds_no_key(case: str) -> None:
    project = a_project()
    run = a_run(project.id if case == "no variables" else new_id())
    store = Store(None if case == "no run" else run, project)
    session = RecordingSession()

    found = read_project_values(
        lambda: session, run.id, refuse, runs=store.runs, projects=store.projects
    )

    assert found == ()
    assert session.closed == 1


def test_a_value_that_cannot_be_decrypted_fails_the_read_and_names_no_value() -> None:
    """Fail closed: a key that changed must not turn into a log read back in clear."""
    project = a_project((EncryptedEnvVar(name="API_KEY", value_enc=FakeCrypto().encrypt(VALUE)),))
    run = a_run(project.id)
    store = Store(run, project)
    session = RecordingSession()

    with pytest.raises(DecryptionError) as raised:
        read_project_values(
            lambda: session, run.id, FakeCrypto, runs=store.runs, projects=store.projects
        )

    assert VALUE not in str(raised.value)
    assert session.closed == 1


def test_a_log_read_fails_rather_than_returning_text_when_a_value_cannot_be_decrypted(
    tmp_path: Path,
) -> None:
    project = a_project((EncryptedEnvVar(name="API_KEY", value_enc=FakeCrypto().encrypt(VALUE)),))
    run = a_run(project.id)
    store = Store(run, project)
    folder = tmp_path / "logs" / str(run.id)
    folder.mkdir(parents=True)
    log = folder / "001-1.log"
    log.write_text(f"token={VALUE}\n", encoding="utf-8")

    def resolve(run_id: UUID) -> tuple[str, ...]:
        return read_project_values(
            RecordingSession, run_id, FakeCrypto, runs=store.runs, projects=store.projects
        )

    reader = RealLogReader(()).for_runs(resolve)

    with pytest.raises(DecryptionError):
        reader.tail(str(log), 40)
    with pytest.raises(DecryptionError):
        reader.read_from(str(log), 0, 200)
    with pytest.raises(DecryptionError):
        reader.read_raw(str(log))


def test_the_resolver_reads_on_every_call_with_the_instance_key(
    monkeypatch: pytest.MonkeyPatch, env: dict[str, str]
) -> None:
    crypto = FakeCrypto()
    keys: list[str] = []
    project = a_project((EncryptedEnvVar(name="A", value_enc=crypto.encrypt("v1")),))
    run = a_run(project.id)
    store = Store(run, project)
    monkeypatch.setattr(module, "FernetCrypto", lambda key: keys.append(key) or crypto)
    settings = Settings()

    resolve = project_log_values(
        RecordingSession, settings, runs=store.runs, projects=store.projects
    )

    reads = [resolve(run.id), resolve(run.id)]

    assert reads == [("v1",), ("v1",)]
    assert len(store.sessions) == len(reads)
    assert keys == [settings.orchestrator_secret_key.get_secret_value()] * len(reads)
