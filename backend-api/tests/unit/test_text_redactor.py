"""The redactor the read-only readers of agent-written text are built with (issue #170).

`RealLogReader.redact` removes the instance credentials and, for the Run asked about, every
form of its Project values — the same set a log of that Run is redacted with. The API's
`text_redactor` builds it from `app.state` on the first text only.
"""

from __future__ import annotations

from collections.abc import Sequence
from types import SimpleNamespace
from uuid import UUID

import pytest

from orchestrator.api import providers_base
from orchestrator.api.providers_base import SESSION_FACTORY, SETTINGS, text_redactor
from orchestrator.domain.redaction import REDACTION
from orchestrator.infrastructure.process.logs import RealLogReader
from orchestrator.infrastructure.settings import Settings

INSTANCE = "sk-instance-credential-170"
VALUE = "proj-value-170"
RUN_ID = UUID("01940000-0000-7000-8000-000000000170")
OTHER_RUN_ID = UUID("01940000-0000-7000-8000-000000000171")


def values(run_id: UUID) -> Sequence[str]:
    return (VALUE,) if run_id == RUN_ID else ()


def test_a_runs_text_loses_the_instance_secret_and_its_project_values() -> None:
    reader = RealLogReader((INSTANCE,)).for_runs(values)

    text = f'{INSTANCE} and {VALUE} and "{VALUE}"'

    assert reader.redact(RUN_ID, text) == f'{REDACTION} and {REDACTION} and "{REDACTION}"'
    assert reader.redact(OTHER_RUN_ID, text) == f'{REDACTION} and {VALUE} and "{VALUE}"'


def test_a_reader_without_run_values_removes_the_instance_secret_only() -> None:
    reader = RealLogReader((INSTANCE,))

    assert reader.redact(RUN_ID, f"{INSTANCE} {VALUE}") == f"{REDACTION} {VALUE}"


def test_the_api_redactor_reads_its_adapters_once_on_the_first_text(
    env: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    built: list[object] = []
    asked: list[UUID] = []

    def project_log_values(session_factory: object, _settings: Settings):  # type: ignore[no-untyped-def]
        built.append(session_factory)

        def resolve(run_id: UUID) -> Sequence[str]:
            asked.append(run_id)
            return values(run_id)

        return resolve

    monkeypatch.setattr(providers_base, "project_log_values", project_log_values)
    monkeypatch.setenv("LITELLM_API_KEY", INSTANCE)
    factory = object()
    state = SimpleNamespace(**{SESSION_FACTORY: factory, SETTINGS: Settings()})
    request = SimpleNamespace(app=SimpleNamespace(state=state))

    redact = text_redactor(request)  # type: ignore[arg-type]

    assert built == []
    assert redact(RUN_ID, f"{VALUE} {INSTANCE}") == f"{REDACTION} {REDACTION}"
    assert redact(RUN_ID, VALUE) == REDACTION
    assert built == [factory]
    assert asked == [RUN_ID]
