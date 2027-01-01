"""The strip line of a step closed in an earlier round names that round (issue #109,
2026-12-25)."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import pytest

from orchestrator.application.rules.initiative_lines import StripFact, strip_line

ENDED = datetime(2026, 11, 24, 21, 30, tzinfo=UTC)


def fact(**overrides: Any) -> StripFact:
    values: dict[str, Any] = {
        "status": "done",
        "kind": "conversation",
        "is_merge": False,
        "forced": False,
        "reason": None,
        "ended_at": ENDED,
        "file_names": ("PRD.md",),
        "is_current": False,
        "attention": None,
        "round": 1,
        "turns": 0,
        "conflicts": 0,
        "position_in_workflow": 0,
        "previous_id": None,
        "previous_is_gate": False,
        "follows_current": False,
    }
    values.update(overrides)
    return StripFact(**values)


@pytest.mark.parametrize(
    ("overrides", "expected"),
    [
        ({"closed_round": 1}, "closed 2026-11-24 · round 1 · PRD.md"),
        ({"closed_round": 2, "file_names": ()}, "closed 2026-11-24 · round 2"),
        ({"closed_round": None}, "closed 2026-11-24 · PRD.md"),
        ({}, "closed 2026-11-24 · PRD.md"),
    ],
)
def test_a_closed_step_names_the_earlier_round_that_closed_it(
    overrides: dict[str, Any], expected: str
) -> None:
    assert strip_line(fact(**overrides)) == expected
