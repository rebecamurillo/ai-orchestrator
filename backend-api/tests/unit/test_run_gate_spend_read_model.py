"""`RunSummaryOut` carries `gate_spend_usd`, the figure the budget check compares, as a
read-only money string (issue #41, 2027-01-01).

No request body declares it, and the exported contract lists it as an optional string.
"""

from __future__ import annotations

import json
from decimal import Decimal
from typing import Any

import pytest
from pydantic import BaseModel

from orchestrator.api.schemas.common import _money_string
from orchestrator.api.schemas.run_views import RunDetailSummaryOut
from orchestrator.api.schemas.runs import RunIn, RunLabelIn, RunSummaryOut
from orchestrator.api.schemas.signals import SignalIn
from orchestrator.application.rules import budget
from orchestrator.domain.ids import new_id
from orchestrator.tools.export_openapi import build_document
from tests.unit.application.writer_fixtures import build_run
from tests.unit.conftest import REPO_ROOT

CONTRACT = REPO_ROOT / "contracts" / "openapi.json"
GATE = Decimal("12.345")


def test_the_summary_serialises_the_gate_figure_as_money() -> None:
    run = build_run("running", gate_spend_usd=GATE)

    body = RunSummaryOut.of(run).model_dump(mode="json")

    assert body["gate_spend_usd"] == "12.345000"
    assert body["gate_spend_usd"] == _money_string(GATE)
    assert body["gate_spend_usd"] == f"{budget.figure(run):.6f}"
    assert body["spend_usd"] == "0.000000"


def test_the_detail_run_carries_the_same_gate_figure() -> None:
    run = build_run("running", gate_spend_usd=GATE)

    body = RunDetailSummaryOut.of_run(run, admitted_signals=()).model_dump(mode="json")

    assert body["gate_spend_usd"] == "12.345000"


@pytest.mark.parametrize("status", ["queued", "running", "done", "failed", "cancelled"])
def test_the_key_is_present_with_no_stop_pause_or_session(status: str) -> None:
    run = build_run(status)
    assert run.park_kind is None
    assert run.pause_requested is False
    assert run.senior_session is False

    summary = RunSummaryOut.of(run).model_dump(mode="json")
    detail = RunDetailSummaryOut.of_run(run, admitted_signals=()).model_dump(mode="json")

    assert summary["gate_spend_usd"] == "0.000000"
    assert detail["gate_spend_usd"] == "0.000000"


@pytest.mark.parametrize("model", [RunIn, RunLabelIn, SignalIn])
def test_no_request_body_declares_the_gate_figure(model: type[BaseModel]) -> None:
    assert "gate_spend_usd" not in model.model_json_schema().get("properties", {})


def test_a_run_request_ignores_a_sent_gate_figure() -> None:
    payload = RunIn.model_validate(
        {
            "template_name": "epic",
            "template_version": 1,
            "project_id": str(new_id()),
            "repository_id": str(new_id()),
            "base_branch": "main",
            "gate_spend_usd": "99",
        }
    )

    assert not hasattr(payload, "gate_spend_usd")
    assert "gate_spend_usd" not in payload.model_dump()


def _assert_optional_string(document: dict[str, Any]) -> None:
    schema = document["components"]["schemas"]["RunSummaryOut"]
    prop = schema["properties"]["gate_spend_usd"]
    assert prop["type"] == "string"
    assert "default" not in prop
    assert "gate_spend_usd" not in schema["required"]
    assert "spend_usd" in schema["required"]


def test_the_exported_contract_lists_an_optional_string() -> None:
    _assert_optional_string(build_document())


def test_the_committed_contract_lists_an_optional_string() -> None:
    _assert_optional_string(json.loads(CONTRACT.read_text()))
