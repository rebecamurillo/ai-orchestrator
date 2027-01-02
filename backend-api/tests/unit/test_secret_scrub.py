"""Instance credentials are removed from agent-written columns on flush (issue #170 item 1).

The application layer redacts the Run's Project values and never holds `LITELLM_API_KEY` or
the Langfuse keys, so the session factory the composition root builds removes them from a
stop reason, its gate record's text, a session reply, a verdict and a trajectory's Story
file before they are stored (AD-5, hard rule 5). No database: the flush hook is fired on an
unbound session.
"""

from __future__ import annotations

import inspect

import pytest
from sqlalchemy.orm import Session

from orchestrator import main as main_module
from orchestrator.domain.ids import new_id
from orchestrator.domain.redaction import REDACTION
from orchestrator.infrastructure.db import create_engine_from, create_session_factory
from orchestrator.infrastructure.db.models.run import (
    AttemptRow,
    GateRecordRow,
    RunRow,
    StepRunRow,
)
from orchestrator.infrastructure.db.models.trajectory import TrajectoryRow
from orchestrator.infrastructure.db.secret_scrub import SCRUBBED, scrub_rows
from orchestrator.infrastructure.settings import Settings

SECRET = "sk-litellm-instance-secret"


def _flush(session: Session) -> None:
    session.dispatch.before_flush(session, None, None)


def test_a_stop_reason_reply_verdict_and_story_file_lose_the_secret(
    env: dict[str, str],
) -> None:
    factory = create_session_factory(create_engine_from(Settings()), ("", SECRET))
    session = factory()
    run = RunRow(id=new_id(), park_reason=f"blocked: key {SECRET}")
    step = StepRunRow(id=new_id(), reason=f"Blocking condition: {SECRET}")
    attempt = AttemptRow(
        id=new_id(),
        output_ref=f"{SECRET} in the story",
        reply=f"the key is {SECRET}",
        verdict_text=f"- {SECRET}",
        verdict_fields={"status": "fail", SECRET: [f"x {SECRET}", 3, None]},
    )
    trajectory = TrajectoryRow(id=new_id(), story_file=f'{{"key": "{SECRET}"}}')
    session.add_all([run, step, attempt, trajectory])

    _flush(session)

    assert run.park_reason == f"blocked: key {REDACTION}"
    assert step.reason == f"Blocking condition: {REDACTION}"
    assert attempt.output_ref == f"{REDACTION} in the story"
    assert attempt.reply == f"the key is {REDACTION}"
    assert attempt.verdict_text == f"- {REDACTION}"
    assert attempt.verdict_fields == {"status": "fail", SECRET: [f"x {REDACTION}", 3, None]}
    assert trajectory.story_file == f'{{"key": "{REDACTION}"}}'
    session.close()


def test_a_gate_record_loses_the_secret_from_its_text_but_keeps_its_payload(
    env: dict[str, str],
) -> None:
    factory = create_session_factory(create_engine_from(Settings()), (SECRET,))
    session = factory()
    payload = {"text": f"use {SECRET}", "kind": "blocked", "mode": "session"}
    record = GateRecordRow(id=new_id(), text=f"Blocking condition: {SECRET}", payload=payload)
    session.add(record)

    _flush(session)

    assert record.text == f"Blocking condition: {REDACTION}"
    assert record.payload == {"text": f"use {SECRET}", "kind": "blocked", "mode": "session"}
    assert SCRUBBED[GateRecordRow] == ("text",)
    session.close()


def test_a_factory_with_no_secrets_stores_the_text_as_it_is(env: dict[str, str]) -> None:
    factory = create_session_factory(create_engine_from(Settings()), ("",))
    session = factory()
    step = StepRunRow(id=new_id(), reason=f"Blocking condition: {SECRET}")
    session.add(step)

    _flush(session)

    assert step.reason == f"Blocking condition: {SECRET}"
    session.close()


def test_a_column_without_the_secret_is_not_written_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    step = StepRunRow(id=new_id(), reason="clean", status="done")
    writes: list[str] = []
    original = StepRunRow.__setattr__

    def record(self: object, name: str, value: object) -> None:
        writes.append(name)
        original(self, name, value)

    monkeypatch.setattr(StepRunRow, "__setattr__", record)

    scrub_rows([step, object()], (SECRET,))

    assert writes == []
    assert step.reason == "clean"


def test_every_scrubbed_column_exists_on_its_row() -> None:
    for row, columns in SCRUBBED.items():
        table = row.__table__  # type: ignore[attr-defined]
        assert set(columns) <= set(table.columns.keys()), row


def test_main_builds_its_session_factory_with_the_instance_secrets() -> None:
    source = "".join(inspect.getsource(main_module.main).split())

    expected = "create_session_factory(create_engine_from(settings),stored_secrets(settings))"
    assert expected in source
