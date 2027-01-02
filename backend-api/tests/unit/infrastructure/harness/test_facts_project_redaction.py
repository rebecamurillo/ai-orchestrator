"""A stored event command and path carry none of the Run's Project values (issue #163; AD-34).

The facts rows are append-only, so the extractor that writes them redacts each event with the
Run's Project values, in every form `domain/redaction.redaction_forms` names, as well as the
instance credentials. A Run whose Project has no values stores its events as before.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from typing import Any
from uuid import UUID

from tests.unit.fakes.clock import EPOCH
from tests.unit.fakes.log_facts import ScriptedLogFacts

from orchestrator.domain.entities.attempt import Attempt
from orchestrator.domain.entities.facts import AttemptFacts, EventFact
from orchestrator.domain.ids import new_id
from orchestrator.domain.redaction import REDACTION
from orchestrator.infrastructure.harness.facts import RedactingLogFacts
from orchestrator.infrastructure.settings import Settings

VALUE = "s3cr3t-value"
QUOTED = 'pa"ss-163'
ESCAPED = json.dumps(QUOTED)[1:-1]
INSTANCE = "instance-credential-163"


def an_attempt() -> Attempt:
    return Attempt(id=new_id(), run_id=new_id(), step_run_id=new_id(), n=1, status="done")


def wrapped(events: tuple[EventFact, ...], secrets: tuple[str, ...], values: Any) -> Any:
    inner = ScriptedLogFacts(AttemptFacts(events=events))
    try:
        return RedactingLogFacts(inner, secrets, run_values=values)  # type: ignore[call-arg]
    except TypeError:
        # an extractor that takes no run-values resolver is the defect itself (issue #163):
        # it is built as the registry builds it, so the assertions name what it stores
        return RedactingLogFacts(inner, secrets)


def resolver(run_id: UUID, values: Sequence[str]) -> Any:
    def run_values(asked: UUID) -> Sequence[str]:
        return values if asked == run_id else ()

    return run_values


def test_a_stored_command_and_path_carry_stars_in_place_of_a_project_value() -> None:
    attempt = an_attempt()
    events = (
        EventFact(
            at=EPOCH,
            conversation="main",
            kind="write",
            command=f'curl -H "Authorization: Bearer {VALUE}"',
            path=f"/w/{VALUE}/a.py",
        ),
        EventFact(at=EPOCH, conversation="main", kind="write", command=f"echo {ESCAPED}"),
    )

    facts = wrapped(events, (), resolver(attempt.run_id, (VALUE, QUOTED))).extract(
        attempt, "/x.log"
    )

    assert facts.events[0].command == f'curl -H "Authorization: Bearer {REDACTION}"'
    assert facts.events[0].path == f"/w/{REDACTION}/a.py"
    assert facts.events[1].command == f"echo {REDACTION}"


def test_an_instance_credential_is_still_redacted_alongside_the_project_values(
    env: dict[str, str],
) -> None:
    token = Settings().github_token.get_secret_value()
    assert token
    attempt = an_attempt()
    event = EventFact(
        at=EPOCH, conversation="main", kind="write", command=f"git push {token} {VALUE}"
    )

    facts = wrapped((event,), (token,), resolver(attempt.run_id, (VALUE,))).extract(
        attempt, "/x.log"
    )

    assert facts.events[0].command == f"git push {REDACTION} {REDACTION}"


def test_another_projects_run_stores_the_same_command_in_clear() -> None:
    attempt = an_attempt()
    command = f'curl -H "Authorization: Bearer {VALUE}"'
    event = EventFact(at=EPOCH, conversation="main", kind="write", command=command)

    facts = wrapped((event,), (), resolver(new_id(), (VALUE,))).extract(attempt, "/x.log")

    assert facts.events[0].command == command
