"""`infrastructure/db/project_values.py`: a Run's Project values for log redaction (#157; AD-34)."""

from __future__ import annotations

from datetime import UTC, datetime
from uuid import UUID

import pytest

from orchestrator.domain.entities.project import EncryptedEnvVar, Project
from orchestrator.domain.ids import new_id
from orchestrator.infrastructure.db import project_values as module
from orchestrator.infrastructure.db.project_values import project_log_values, read_project_values
from orchestrator.infrastructure.settings import Settings
from tests.unit.fakes.crypto import FakeCrypto

NOW = datetime(2027, 1, 1, tzinfo=UTC)
RUN_ID = UUID("01940000-0000-7000-8000-000000000157")


class RecordingSession:
    def __init__(self) -> None:
        self.closed = 0

    def close(self) -> None:
        self.closed += 1


class _Run:
    def __init__(self, project_id: UUID) -> None:
        self.project_id = project_id


class _Answering:
    def __init__(self, answer: object) -> None:
        self.answer = answer
        self.asked: list[UUID] = []

    def get(self, id_: UUID) -> object:
        self.asked.append(id_)
        return self.answer


def a_project(variables: tuple[EncryptedEnvVar, ...] = ()) -> Project:
    return Project(
        id=new_id(),
        name="Acme",
        slug="acme",
        context_text="",
        context_paths=(),
        env_vars_enc=variables,
        log_prompt_content=False,
        created_at=NOW,
        updated_at=NOW,
    )


def wire(monkeypatch: pytest.MonkeyPatch, run: object, project: object) -> None:
    monkeypatch.setattr(module, "SQLAlchemyRunRepository", lambda _s: _Answering(run))
    monkeypatch.setattr(module, "SQLAlchemyProjectRepository", lambda _s: _Answering(project))


def refuse() -> FakeCrypto:
    raise AssertionError("no key is built for a Run with nothing to decrypt")


def test_the_projects_decrypted_values_are_returned(monkeypatch: pytest.MonkeyPatch) -> None:
    crypto = FakeCrypto()
    project = a_project(
        (
            EncryptedEnvVar(name="API_KEY", value_enc=crypto.encrypt("proj-value-157")),
            EncryptedEnvVar(name="EMPTY", value_enc=crypto.encrypt("")),
        )
    )
    wire(monkeypatch, _Run(project.id), project)
    session = RecordingSession()

    assert read_project_values(lambda: session, RUN_ID, lambda: crypto) == ("proj-value-157",)
    assert session.closed == 1


@pytest.mark.parametrize(
    ("run", "project"),
    [(None, None), (_Run(new_id()), None), (_Run(new_id()), a_project())],
    ids=["no run", "no project", "no variables"],
)
def test_nothing_to_redact_answers_empty_and_builds_no_key(
    monkeypatch: pytest.MonkeyPatch, run: object, project: object
) -> None:
    wire(monkeypatch, run, project)
    session = RecordingSession()

    assert read_project_values(lambda: session, RUN_ID, refuse) == ()
    assert session.closed == 1


def test_the_resolver_reads_on_every_call_with_the_instance_key(
    monkeypatch: pytest.MonkeyPatch, env: dict[str, str]
) -> None:
    crypto = FakeCrypto()
    keys: list[str] = []
    project = a_project((EncryptedEnvVar(name="A", value_enc=crypto.encrypt("v1")),))
    runs = _Answering(_Run(project.id))
    monkeypatch.setattr(module, "SQLAlchemyRunRepository", lambda _s: runs)
    monkeypatch.setattr(module, "SQLAlchemyProjectRepository", lambda _s: _Answering(project))
    monkeypatch.setattr(module, "FernetCrypto", lambda key: keys.append(key) or crypto)
    settings = Settings()

    resolve = project_log_values(RecordingSession, settings)

    assert resolve(RUN_ID) == ("v1",)
    assert resolve(RUN_ID) == ("v1",)
    assert runs.asked == [RUN_ID, RUN_ID]
    assert keys == [settings.orchestrator_secret_key.get_secret_value()] * 2
