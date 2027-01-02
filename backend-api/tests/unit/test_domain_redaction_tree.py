"""`redact_tree`: every string of a JSON-safe value, mapping keys included, redacted
(issue #170: a `spec-gate` verdict's frontmatter fields are the agent's text)."""

from __future__ import annotations

from orchestrator.domain.redaction import REDACTION, redact_tree

VALUE = "s3cr3t-value"
NUMBER = 7


def test_keys_and_string_leaves_are_redacted_at_every_depth() -> None:
    tree = {"note": f"rotate {VALUE}", VALUE: [{"key": VALUE}, 3, 1.5, True, None]}

    assert redact_tree(tree, iter((VALUE,))) == {
        "note": f"rotate {REDACTION}",
        REDACTION: [{"key": REDACTION}, 3, 1.5, True, None],
    }


def test_a_scalar_that_is_not_a_string_is_kept() -> None:
    assert redact_tree(NUMBER, (VALUE,)) == NUMBER


def test_no_values_leave_the_tree_equal() -> None:
    tree = {"a": [VALUE]}

    assert redact_tree(tree, ()) == tree
