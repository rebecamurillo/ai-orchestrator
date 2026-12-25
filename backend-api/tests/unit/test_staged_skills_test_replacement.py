"""Issue #99: `staged-implement` updates the tests pinning a behaviour its spec declares
changed by replacing their assertions, in scope and without stopping; `staged-review` checks
that it did. Read the way `test_staged_plan_test_impact.py` reads a skill. No shipped
template is pinned."""

from __future__ import annotations

from pathlib import Path

SKILLS = Path(__file__).resolve().parents[3] / "ia-agents-skills"
#: The one sentence both skills state, word for word, so the two cannot drift apart.
RULE = "tests that pin changed behaviour are updated by replacement"
NEVER = ("delet", "skip", "weaken")


def skill(name: str) -> str:
    return " ".join((SKILLS / name / "SKILL.md").read_text().lower().split())


def section(text: str, start: str, end: str) -> str:
    return text[text.index(start) : text.index(end)]


def test_the_implementer_replaces_in_step_three_and_does_not_stop_for_it() -> None:
    step = section(skill("staged-implement"), "## 3. implement", "## 4. verify")

    assert RULE in step
    assert "listed or not" in step
    assert "not a break to stop on" in step
    assert "do not report blocked for it" in step
    assert "replaced: <test>" in step
    for word in NEVER:
        assert word in step


def test_a_sent_back_implementer_follows_the_same_rule() -> None:
    sent_back = section(
        skill("staged-implement"), "## sent back", "the orchestrator sends this stage back"
    )

    assert "update it by replacement, as step 3 says" in sent_back


def test_the_reviewer_checks_it_at_every_tier() -> None:
    review = section(skill("staged-review"), "## 2. review at that tier", "- **s**")

    assert "at every tier, check the existing tests the diff changed" in review
    assert RULE in review
    assert "high `patch` finding" in review
    assert "not a finding, even when `## do not touch` did not list it" in review
