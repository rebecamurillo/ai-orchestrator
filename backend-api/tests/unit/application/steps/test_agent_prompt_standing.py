"""Issue #99: the Run's standing rules reach every later `agent` dispatch.

`compose_prompt` appends them after `prompt_extra` and before the Answer, through the row's
`standing` clause, or bare when the row declares none; the executor passes the rules of the
Run it is dispatching for, as the walker read it when the row started.
"""

from __future__ import annotations

from typing import Any

from orchestrator.application.steps.agent import AgentExecutor
from orchestrator.application.steps.agent_prompt import compose_prompt
from orchestrator.domain.ids import new_id
from orchestrator.domain.values import StandingRule
from tests.unit.application.steps.agent_fixtures import (
    PROMPTS,
    a_gate_record,
    a_run,
    a_world,
    an_agent_row,
    resolved,
)
from tests.unit.fakes.clock import EPOCH

FIRST = (
    "Run the skill bmad-build-auto in folder+id dispatch mode: "
    "spec folder specs/notifications, story id 4-1."
)
CLAUSE = "Standing rules for this Run:\n{rules}"
RULES = (
    "Adding registry rows for new files is allowed, add only.",
    "Update a test pinning changed behaviour by replacing its assertions.",
)
LISTED = f"- {RULES[0]}\n- {RULES[1]}"


def with_clause(**over: Any) -> dict[str, Any]:
    return resolved(prompts={**PROMPTS, "standing": CLAUSE}, **over)


def test_no_rule_leaves_the_prompt_exactly_as_it_was() -> None:
    assert compose_prompt(with_clause(), None, None, standing=()) == f"{FIRST} Read X."


def test_the_rules_follow_prompt_extra_through_the_standing_clause() -> None:
    prompt = compose_prompt(with_clause(), None, None, standing=RULES)

    assert prompt == f"{FIRST} Read X. Standing rules for this Run:\n{LISTED}"


def test_a_row_without_the_clause_receives_the_rules_bare() -> None:
    prompt = compose_prompt(resolved(), None, None, standing=RULES)

    assert prompt == f"{FIRST} Read X. {LISTED}"


def test_a_clause_that_names_no_token_is_followed_by_the_rules() -> None:
    row = resolved(prompts={**PROMPTS, "standing": "Standing rules:"})

    assert compose_prompt(row, None, None, standing=RULES[:1]) == (
        f"{FIRST} Read X. Standing rules:\n- {RULES[0]}"
    )


def test_the_answer_still_comes_last() -> None:
    record = a_gate_record(an_agent_row(), "answer", {"condition": "C", "answer": "A"})

    prompt = compose_prompt(with_clause(), record, None, standing=RULES[:1])

    assert prompt == (
        f"{FIRST} Read X. Standing rules for this Run:\n- {RULES[0]} "
        'Answer from the operator to the blocking condition "C": A'
    )


def test_braces_inside_a_rule_are_inert() -> None:
    prompt = compose_prompt(with_clause(prompt_extra=""), None, None, standing=("keep {skill}",))

    assert prompt == f"{FIRST} Standing rules for this Run:\n- keep {{skill}}"


def test_the_own_text_forms_carry_the_rules_too() -> None:
    row = with_clause(prompt="Do the thing.", prompt_extra="")

    assert compose_prompt(row, None, None, standing=RULES[:1]) == (
        f"Do the thing. Standing rules for this Run:\n- {RULES[0]}"
    )


def test_the_executor_dispatches_with_the_rules_of_its_run() -> None:
    rules = tuple(StandingRule(id=new_id(), text=text, at=EPOCH) for text in RULES)
    world = a_world(with_resolved=with_clause(), run=a_run(standing_rules=rules))

    AgentExecutor().execute(world.ctx)

    [start] = [call for call in world.harness.calls if call["method"] == "start"]
    assert start["prompt"].endswith(f"Read X. Standing rules for this Run:\n{LISTED}")
