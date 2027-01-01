"""Tier-2 command output is stored without the Project's variable values (issue #157; AD-34).

The commands run with the Project env, so their output can print those values; the stored
`tier2:{side}:{kind}` body must carry the redaction marker instead.
"""

from __future__ import annotations

from orchestrator.infrastructure.redact import REDACTION
from tests.unit.application.analysis.test_tier2 import Harness, log

PROJECT_VALUE = "proj-value-157"


def test_a_project_value_printed_by_a_tier2_command_is_redacted_in_the_stored_output() -> None:
    harness = Harness({"lint": "L"}, files={log("head", "lint"): f"{PROJECT_VALUE} printed"})
    harness.env = {"API_KEY": PROJECT_VALUE}

    stored = {a.tool: a.body for a in harness.run().artifacts}

    assert PROJECT_VALUE.encode() not in stored["tier2:head:lint"]
    assert stored["tier2:head:lint"] == f"{REDACTION} printed".encode()
