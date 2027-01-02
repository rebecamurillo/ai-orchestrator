"""The `fail_to_pass` listing is stored without the Project's values (issue #157; AD-34)."""

from __future__ import annotations

import json

from orchestrator.domain.redaction import REDACTION
from tests.unit.application.analysis.test_tier2 import _case, f2p_harness

PROJECT_VALUE = "proj-value-157"


def test_a_project_value_in_a_failure_reason_is_redacted_in_the_listing() -> None:
    report = (
        "<testsuite>"
        + _case("new0", f'<failure message="expected {PROJECT_VALUE}"/>')
        + _case("new1", "<skipped/>")
        + "</testsuite>"
    )
    harness = f2p_harness(report)
    harness.env = {"API_KEY": PROJECT_VALUE, "MODE": "fail"}

    result = harness.run()
    listed = next(a for a in result.artifacts if a.tool == "fail_to_pass")
    rows = json.loads(listed.body)

    assert PROJECT_VALUE.encode() not in listed.body
    assert rows[0]["reason"] == f"expected {REDACTION}"
    assert [row["outcome"] for row in rows[:2]] == ["fail", "skipped"]
    assert set(rows[0]) == {"file", "classname", "name", "outcome", "reason"}


def test_a_long_line_of_a_multi_line_value_in_a_failure_reason_is_redacted() -> None:
    value = "-----BEGIN KEY-----\nAAAABBBBCCCC\n-----END KEY-----"
    report = (
        "<testsuite>"
        + _case("new0", '<failure message="got AAAABBBBCCCC"/>')
        + _case("new1", "<skipped/>")
        + "</testsuite>"
    )
    harness = f2p_harness(report)
    harness.env = {"KEY": value, "MODE": "fail"}

    listed = next(a for a in harness.run().artifacts if a.tool == "fail_to_pass")

    assert b"AAAABBBBCCCC" not in listed.body
    assert json.loads(listed.body)[0]["reason"] == f"got {REDACTION}"
