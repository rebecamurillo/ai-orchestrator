"""The registry of log extractors, keyed by harness name (AGENTS.md "Data capture").

Every extractor is wrapped so an event's command and path are redacted before they are stored
(AD-5), with the Run's Project values too when the registry is given a resolver (AD-34, issue
#163): the fact rows are append-only, so what is stored is what every reader gets.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from pathlib import Path
from uuid import UUID

from orchestrator.domain.entities.attempt import Attempt
from orchestrator.domain.entities.facts import AttemptFacts
from orchestrator.domain.ports.catalogue import Catalogue
from orchestrator.domain.ports.log_facts import LogFacts, LogFactsCapabilities
from orchestrator.domain.redaction import redact_all, redaction_forms
from orchestrator.infrastructure.harness.claude.facts import ClaudeLogFacts
from orchestrator.infrastructure.harness.codex.facts import CodexLogFacts
from orchestrator.infrastructure.harness.fake.facts import FakeLogFacts
from orchestrator.infrastructure.harness.opencode.facts import OpenCodeLogFacts
from orchestrator.infrastructure.metrics_catalogue import PackageCatalogue
from orchestrator.infrastructure.process.logs import log_secrets
from orchestrator.infrastructure.settings import Settings


class RedactingLogFacts:
    """An extractor whose stored commands and paths carry no instance secret and none of the
    Run's Project values."""

    def __init__(
        self,
        inner: LogFacts,
        secrets: tuple[str, ...],
        run_values: Callable[[UUID], Sequence[str]] | None = None,
    ) -> None:
        self._inner = inner
        self._secrets = secrets
        self._run_values = run_values
        self.name: str = inner.name
        self.version: int = inner.version
        self.capabilities: LogFactsCapabilities = inner.capabilities

    def extract(self, attempt: Attempt, log_path: str) -> AttemptFacts:
        facts = self._inner.extract(attempt, log_path)
        values = self._values(attempt.run_id)
        events = tuple(
            event.model_copy(
                update={
                    "command": _redacted(event.command, values),
                    "path": _redacted(event.path, values),
                }
            )
            for event in facts.events
        )
        return facts.model_copy(update={"events": events})

    def _values(self, run_id: UUID) -> tuple[str, ...]:
        if self._run_values is None:
            return self._secrets
        return (*self._secrets, *redaction_forms(self._run_values(run_id)))


def _redacted(text: str | None, values: tuple[str, ...]) -> str | None:
    return None if text is None else redact_all(text, values)


def build_log_facts(
    settings: Settings, run_values: Callable[[UUID], Sequence[str]] | None = None
) -> dict[str, LogFacts]:
    """The extractors this instance has, by harness name. A composition root that stores
    facts passes `run_values` (`db/project_values.project_log_values`)."""
    secrets = log_secrets(settings)

    def wrap(inner: LogFacts) -> RedactingLogFacts:
        return RedactingLogFacts(inner, secrets, run_values)

    opencode = wrap(OpenCodeLogFacts())
    return {
        "fake": wrap(FakeLogFacts()),
        "claude": wrap(ClaudeLogFacts(test_run_patterns(PackageCatalogue()))),
        "codex": wrap(CodexLogFacts()),
        "opencode": opencode,
        "local": opencode,
    }


def test_run_patterns(catalogue: Catalogue) -> tuple[str, ...]:
    """The `test_run_patterns` parameter of method 1 of `activity.test_runs`."""
    entries = {e.id: e for e in catalogue.entries()}
    method = next(m for m in entries["activity.test_runs"].methods if m.n == 1)
    return tuple(str(p) for p in method.parameters["test_run_patterns"])  # type: ignore[attr-defined]


def log_file_exists(path: str) -> bool:
    """Whether a log is still on disk."""
    return Path(path).is_file()
