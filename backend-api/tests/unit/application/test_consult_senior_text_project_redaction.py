"""What the senior wrote is stored without the Run's Project values (issue #163; AD-34).

A consult that ends with an answer or an accept is not parked, so its texts do not go
through the park reason's redaction: the row reason `senior answered: …`, the
`senior_answer` record's text (posted under "Earlier answers" and returned by the Run
detail) and the `senior_accept` record's text and payload reason. The step redacts each
where it is made. The answer the build agent is resumed with stays as the senior wrote it:
the agent's process already holds the Project's variables. A Project with no values stores
the same text as before (a consult never runs without a Run environment: it is a git kind).
"""

from __future__ import annotations

import json

from orchestrator.application.jobs.chat_facts import stop_facts
from orchestrator.application.rules.chat_message import Answer
from orchestrator.application.steps.agent import AgentExecutor
from orchestrator.domain.redaction import REDACTION
from orchestrator.domain.values import StepResult
from tests.unit.application.consult_fixtures import QUESTION, a_consult_world, a_decision
from tests.unit.application.steps.test_agent_failure_project_redaction import with_values
from tests.unit.application.test_consult_apply import BUILD, a_running_world, apply
from tests.unit.application.test_consult_review_run import (
    FROZEN,
    HITS,
    OTHER,
    a_review_world,
    accepting,
)
from tests.unit.application.test_consult_review_run import QUESTION as HIT_QUESTION
from tests.unit.application.writer_fixtures import World, an_attempt
from tests.unit.fakes.chat_world import World as ChatWorld

VALUE = "s3cr3t-value"
QUOTED = 'pa"ss-163'
ANSWER_CLAUSE = 'Senior to "{condition}": {answer}'
SAID = f"Set {VALUE} in the header."
SHOWN = f"Set {REDACTION} in the header."


def answered(body: str = SAID, **env_vars: str) -> StepResult:
    world = a_consult_world(decision=a_decision("answer", body))
    return AgentExecutor().execute(with_values(world.ctx, **env_vars))


def accepted(reason: str, **env_vars: str) -> StepResult:
    world = a_review_world(accepting(f"[{FROZEN}, {OTHER}]", reason=reason))
    return AgentExecutor().execute(with_values(world.ctx, **env_vars))


def a_consulted_world(kind: str, **entry: object) -> World:
    world = a_running_world(consults={kind: {"state": "due", "snapshot": {}, **entry}})
    an_attempt(world, BUILD, n=1)
    an_attempt(world, BUILD, n=2)
    return world


def stored(result: StepResult) -> World:
    assert result.consult is not None
    world = a_consulted_world(result.consult.kind, question=result.consult.question, hits=HITS)
    apply(world, result)
    return world


# ── an answer ────────────────────────────────────────────────────────────────


def test_an_answer_is_stored_without_the_value_and_resumes_the_agent_with_it() -> None:
    result = answered(API_TOKEN=VALUE)

    assert result.reason == f"senior answered: {SHOWN}"
    assert result.consult is not None
    assert result.consult.answer == SAID
    [record] = stored(result).records()
    assert record.event == "senior_answer"
    assert record.text == SHOWN
    assert record.payload["text"] == ANSWER_CLAUSE.format(condition=QUESTION, answer=SAID)


def test_a_json_escaped_project_value_in_an_answer_is_redacted_too() -> None:
    escaped = json.dumps(QUOTED)[1:-1]

    result = answered(f'send {{"token": "{escaped}"}}', API_TOKEN=QUOTED)

    shown = f'send {{"token": "{REDACTION}"}}'
    assert result.reason == f"senior answered: {shown}"
    [record] = stored(result).records()
    assert record.text == shown
    assert escaped in record.payload["text"]


def test_the_earlier_answers_of_a_chat_post_carry_the_marker_not_the_value() -> None:
    [record] = stored(answered(API_TOKEN=VALUE)).records()
    chat = ChatWorld()
    run = chat.add_run()
    chat.add_record(
        run.id,
        event=record.event,
        actor=record.actor,
        path=f"epics[1].{BUILD}",
        text=record.text,
        payload=record.payload,
    )

    facts = stop_facts(chat.chat_ports(), run, None)

    assert facts.answers == (Answer("Senior", SHOWN),)


def test_an_answer_of_a_project_with_no_values_is_stored_as_written() -> None:
    result = answered()

    assert result.reason == f"senior answered: {SAID}"
    assert result.consult is not None
    assert result.consult.answer_shown is None
    [record] = stored(result).records()
    assert record.text == SAID


# ── an accept ────────────────────────────────────────────────────────────────


def test_an_accept_reason_is_stored_without_the_value() -> None:
    result = accepted(f"the fixture holds {VALUE}", API_TOKEN=VALUE)

    assert result.consult is not None
    assert result.consult.question == HIT_QUESTION
    [record] = stored(result).records()
    assert record.event == "senior_accept"
    assert VALUE not in record.text
    assert record.text == (
        f"accepted by the senior: {FROZEN}, {OTHER} · the fixture holds {REDACTION}"
    )
    assert record.payload["reason"] == f"the fixture holds {REDACTION}"


def test_an_accept_reason_of_another_project_is_stored_as_written() -> None:
    result = accepted(f"the fixture holds {VALUE}", API_TOKEN="another-value")

    [record] = stored(result).records()
    assert record.payload["reason"] == f"the fixture holds {VALUE}"
