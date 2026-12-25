"""Issue #99: the sixth `prompts` clause, `standing`, is declared, validated and planned onto
the row like the other five; its `{rules}` token is the executor's and travels untouched."""

from __future__ import annotations

from orchestrator.application.templates.agent_row import PROMPTS_KEY
from orchestrator.application.templates.table import PROMPTS_KEYS
from tests.unit.application.templates.test_plan_agent_row import (
    FOLDER,
    IN_LOOP,
    planned,
    resolved,
)

DECLARED = 'prompts: { halt: "Halt after planning." }'


def test_standing_is_a_prompts_clause() -> None:
    assert "standing" in PROMPTS_KEYS


def test_a_declared_standing_clause_is_resolved_onto_the_row() -> None:
    text = IN_LOOP.replace(
        DECLARED,
        'prompts: { halt: "Halt after planning.", standing: "Rules for {{spec_folder}}: {rules}" }',
    )

    row = resolved(planned(text), "things[0].work")

    assert row[PROMPTS_KEY] == {
        "halt": "Halt after planning.",
        "standing": f"Rules for {FOLDER}: {{rules}}",
    }
