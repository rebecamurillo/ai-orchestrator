"""The Run detail serves no `senior_answer` payload text (issue #170, comment).

The payload keeps the answer as written, because the agent is resumed with it
(`apply_consult`); the record's display `text` is redacted since #163/#169. The Run detail
publishes a record through `GateRecordOut`, which carries only the payload's `mode`, and the
alert's `payload` is the parking record's only, which a `senior_answer` never is.
"""

from __future__ import annotations

from datetime import UTC, datetime

from orchestrator.api.schemas.run_detail_parts import GateRecordOut
from orchestrator.application.rules.protected_paths import park_record_payload
from orchestrator.domain.entities.gate_record import GateRecord
from orchestrator.domain.ids import new_id
from orchestrator.domain.redaction import REDACTION
from orchestrator.domain.statuses import PARK_KINDS
from tests.unit.application.test_run_step_drawer import a_run

VALUE = "s3cr3t-value"
AT = datetime(2027, 1, 2, tzinfo=UTC)


def _answer(run_id: object) -> GateRecord:
    return GateRecord(  # type: ignore[arg-type]
        id=new_id(),
        run_id=run_id,
        at=AT,
        path="stories[0].build",
        event="senior_answer",
        actor="senior",
        text=f"use {REDACTION}",
        payload={"text": f"use {VALUE}", "kind": "blocked", "mode": "session"},
    )


def test_the_published_record_carries_the_mode_but_not_the_payload_text() -> None:
    out = GateRecordOut.of(_answer(new_id()))

    assert out.mode == "session"
    assert VALUE not in out.model_dump_json()


def test_a_senior_answer_is_never_the_alerts_payload() -> None:
    assert "senior_answer" not in PARK_KINDS
    run = a_run(park_kind="blocked")
    answer = _answer(run.id)

    assert park_record_payload([answer], run) == {}
