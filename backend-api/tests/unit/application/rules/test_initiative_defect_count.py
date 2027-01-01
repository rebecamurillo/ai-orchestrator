"""`rules/initiative_transitions.defect_count` (issue #146).

Only the blocking findings of a gate result are counted.
"""

from __future__ import annotations

from orchestrator.application.rules import initiative_transitions as rules

FENCE = "`" * 3
TWO_DEFECTS = 2


def test_carry_over_and_nit_bullets_are_not_defects() -> None:
    text = (
        "# Round 1\n\n## tech\n- contract field `id` read as `uuid`\n- command without record\n\n"
        "## Build carry-overs\n- 1-2 AC3: ... test `test_x`\n- 2-1 AC1: ...\n\n"
        "## Nits\n- 1-1: wording\n"
    )

    assert rules.defect_count(text) == TWO_DEFECTS


def test_the_section_after_an_excluded_one_counts_again() -> None:
    text = "## ux\n- flow has no empty state\n\n### nits\n- spacing\n\n## tech\n- missing index\n"

    assert rules.defect_count(text) == TWO_DEFECTS


def test_bullets_inside_a_fenced_block_of_a_finding_are_not_defects() -> None:
    text = (
        "## tech\n- the config example is wrong:\n\n"
        f"{FENCE}yaml\n- x\n- y\n{FENCE}\n"
        "- second finding\n"
    )

    assert rules.defect_count(text) == TWO_DEFECTS


def test_nested_bullets_are_not_defects() -> None:
    assert rules.defect_count("- a\n- b\nplain\n  - nested") == TWO_DEFECTS


def test_defects_written_as_headings_give_no_count() -> None:
    assert rules.defect_count("### D1 contract\nbody\n") is None


def test_an_empty_message_gives_no_count() -> None:
    assert rules.defect_count("") is None


def test_a_message_of_only_carry_overs_and_nits_gives_no_count() -> None:
    assert rules.defect_count("## Build carry-overs\n- a\n\n## Nits\n- b\n") is None
