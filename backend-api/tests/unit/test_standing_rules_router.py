"""Issue #99 at the HTTP shape: a standing answer and a revoke through `POST /runs/{id}/signals`,
the offer in `admitted_signals`, and the list in the Run detail's `run` field."""

from __future__ import annotations

import pytest

from orchestrator.api.schemas.run_detail_parts import StandingRuleOut
from orchestrator.api.schemas.run_views import RunDetailSummaryOut
from orchestrator.domain.ids import new_id
from orchestrator.domain.values import StandingRule
from tests.unit.application.writer_fixtures import EPIC_PLAN, World, a_world, build_run
from tests.unit.fakes.clock import EPOCH
from tests.unit.test_signals_router import Api

HTTP_OK = 200
HTTP_CONFLICT = 409
BUILD = "stories[0].build"
RUNS = "/api/v1/runs"
WORDS = "Adding registry rows for new files is allowed, add only."


def blocked() -> World:
    return a_world(
        "needs_you",
        EPIC_PLAN,
        {BUILD: "blocked"},
        park_kind="blocked",
        park_path=BUILD,
        park_reason="may I add a registry row?",
    )


async def test_a_standing_answer_is_kept_and_the_run_then_offers_a_revoke(
    env: dict[str, str],
) -> None:
    api = Api(env, blocked())
    body = {"kind": "answer", "payload": {"text": WORDS, "mode": "restart", "standing": True}}

    async with api.client() as client:
        answered = await client.post(f"{RUNS}/{api.world.run.id}/signals", json=body)

    assert answered.status_code == HTTP_OK
    assert answered.json()["admitted_signals"][-1] == "revoke_rule"
    [rule] = api.world.stored_run().standing_rules
    assert (rule.text, rule.path) == (WORDS, BUILD)


async def test_a_revoke_removes_the_rule(env: dict[str, str]) -> None:
    rule = StandingRule(id=new_id(), text=WORDS, path=BUILD, at=EPOCH)
    api = Api(env, a_world("running", EPIC_PLAN, {BUILD: "running"}, standing_rules=(rule,)))
    body = {"kind": "revoke_rule", "payload": {"rule_id": str(rule.id)}}

    async with api.client() as client:
        revoked = await client.post(f"{RUNS}/{api.world.run.id}/signals", json=body)
        again = await client.post(f"{RUNS}/{api.world.run.id}/signals", json=body)

    assert revoked.status_code == HTTP_OK
    assert "revoke_rule" not in revoked.json()["admitted_signals"]
    assert api.world.stored_run().standing_rules == ()
    assert again.status_code == HTTP_CONFLICT


@pytest.mark.parametrize("path", [BUILD, None])
def test_the_detail_lists_each_rule(path: str | None) -> None:
    rule = StandingRule(id=new_id(), text=WORDS, path=path, at=EPOCH)

    out = RunDetailSummaryOut.of_run(
        build_run("running", standing_rules=(rule,)), admitted_signals=("revoke_rule",)
    )

    assert out.standing_rules == [StandingRuleOut(id=rule.id, text=WORDS, path=path, at=EPOCH)]
    assert out.model_dump(mode="json")["standing_rules"][0]["at"].endswith("Z")


def test_the_contract_keeps_the_field_optional() -> None:
    schema = RunDetailSummaryOut.model_json_schema()

    assert "standing_rules" not in schema.get("required", [])
