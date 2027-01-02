"""`domain/redaction.py`: the one replacement rule, applied by adapters and by tier 2 (#157)."""

from __future__ import annotations

from orchestrator.domain.redaction import REDACTION, redact, redact_all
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
