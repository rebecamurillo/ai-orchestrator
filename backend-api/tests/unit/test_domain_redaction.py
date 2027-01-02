"""`domain/redaction.py`: the one replacement rule, applied by adapters and by tier 2 (#157)."""

from __future__ import annotations

import json

from orchestrator.domain.redaction import (
    MIN_LINE,
    REDACTION,
    redact,
    redact_all,
    redact_all_bytes,
    redaction_forms,
)
from orchestrator.infrastructure import redact as reexport


def test_the_infrastructure_module_re_exports_the_same_rule() -> None:
    assert reexport.redact is redact
    assert reexport.REDACTION is REDACTION


def test_a_blank_token_replaces_nothing() -> None:
    assert redact("abc", "") == "abc"


def test_every_value_is_replaced() -> None:
    assert redact_all("a=one b=two", ("one", "two")) == f"a={REDACTION} b={REDACTION}"


def test_blank_values_are_dropped() -> None:
    assert redact_all("abc", ("", "b")) == f"a{REDACTION}c"


def test_no_values_reads_unchanged() -> None:
    assert redact_all("abc", ()) == "abc"


def test_the_longest_value_is_replaced_first_so_no_tail_is_left_in_clear() -> None:
    assert redact_all("key=secret-long", ("secret", "secret-long")) == f"key={REDACTION}"


# ── spans: every occurrence in the original text, merged ─────────────────────


def test_overlapping_values_leave_no_fragment() -> None:
    assert redact_all("x=abcdef", ("abcd", "cdef")) == f"x={REDACTION}"


def test_touching_values_become_one_marker() -> None:
    assert redact_all("x=abcd;", ("ab", "cd")) == f"x={REDACTION};"


def test_overlapping_occurrences_of_one_value_are_one_marker() -> None:
    assert redact_all("x=aaa y", ("aa",)) == f"x={REDACTION} y"


def test_a_value_the_marker_would_form_is_not_matched_in_the_marker() -> None:
    assert redact_all("a-b", ("a", "*")) == f"{REDACTION}-b"


def test_the_byte_form_redacts_the_same_spans_and_keeps_undecodable_bytes() -> None:
    data = b"\xff x=abcdef \xfe"

    expected = b"\xff x=" + REDACTION.encode() + b" \xfe"

    assert redact_all_bytes(data, ("abcd", "cdef", "")) == expected


def test_the_byte_form_matches_a_non_ascii_value_by_its_utf8_bytes() -> None:
    assert redact_all_bytes("k=päss".encode(), ("päss",)) == f"k={REDACTION}".encode()


# ── the forms a Project value takes in a stream-json log ─────────────────────


def test_a_plain_value_has_one_form() -> None:
    assert redaction_forms(("plain-value",)) == ("plain-value",)


def test_blank_values_have_no_form() -> None:
    assert redaction_forms(("", "")) == ()


def test_a_quote_is_matched_json_escaped_and_escaped_twice() -> None:
    value = 'pa"ss-157'
    forms = set(redaction_forms((value,)))

    assert {value, json.dumps(value)[1:-1], json.dumps(json.dumps(value)[1:-1])[1:-1]} <= forms


def test_a_backslash_is_matched_json_escaped() -> None:
    value = "pa\\ss-157"

    assert json.dumps(value)[1:-1] in redaction_forms((value,))


def test_a_non_ascii_value_is_matched_with_and_without_ensure_ascii() -> None:
    value = "pässwörd-157"
    forms = redaction_forms((value,))

    assert json.dumps(value)[1:-1] in forms
    assert json.dumps(value, ensure_ascii=False)[1:-1] == value
    assert value in forms
    assert json.dumps(json.dumps(value)[1:-1])[1:-1] in forms


def test_each_long_line_of_a_multi_line_value_is_a_form_of_its_own() -> None:
    value = "-----BEGIN KEY-----\n  AAAABBBBCCCC  \n}\n-----END KEY-----"
    forms = redaction_forms((value,))

    assert value in forms
    assert json.dumps(value)[1:-1] in forms
    assert {"-----BEGIN KEY-----", "AAAABBBBCCCC", "-----END KEY-----"} <= set(forms)
    assert "}" not in forms
    assert "  AAAABBBBCCCC  " not in forms


def test_a_line_shorter_than_the_minimum_is_not_a_form() -> None:
    value = "short\n" + "x" * MIN_LINE

    assert "short" not in redaction_forms((value,))
    assert "x" * MIN_LINE in redaction_forms((value,))


def test_the_forms_are_redacted_in_a_doubly_encoded_tool_result() -> None:
    value = 'a"b\\c-ü-157'
    inner = json.dumps({"stdout": f"SECRET={value}"})
    line = json.dumps({"type": "user", "content": inner})

    redacted = redact_all(line, redaction_forms((value,)))

    assert "SECRET=" + REDACTION in redacted
    assert value not in redacted
    assert json.dumps(value)[1:-1] not in redacted
