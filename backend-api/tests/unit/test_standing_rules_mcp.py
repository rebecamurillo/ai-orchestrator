"""Issue #99 through MCP: `send_signal` carries a standing answer and a revoke unchanged, and
its description says when an agent may mark an answer standing."""

from __future__ import annotations

from tests.unit.test_stop_identity_clients import RUN, RecordingApi, send_signal


async def test_a_standing_answer_and_a_revoke_reach_the_signals_route_unchanged() -> None:
    api = RecordingApi()

    await send_signal(api)(RUN, "answer", {"text": "add only", "standing": True}, stop=1)
    await send_signal(api)(RUN, "revoke_rule", {"rule_id": "r1"})

    assert api.posts == [
        (
            f"/runs/{RUN}/signals",
            {"kind": "answer", "payload": {"text": "add only", "standing": True}, "stop": 1},
        ),
        (f"/runs/{RUN}/signals", {"kind": "revoke_rule", "payload": {"rule_id": "r1"}}),
    ]


def test_the_description_names_both_and_the_condition() -> None:
    doc = send_signal(RecordingApi()).__doc__

    assert '"standing": true' in (doc or "")
    assert "revoke_rule" in (doc or "")
    assert "only when the operator said" in (doc or "")
