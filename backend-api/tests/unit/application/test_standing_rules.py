"""Issue #99: an answer kept for the rest of its Run, and the signal that revokes one.

`answer {standing: true}` is applied as every answer is and also appends the answer's words to
`run.standing_rules`; `revoke_rule {rule_id}` removes one and moves nothing else. Both are
`signal_run`'s writes (AD-8), and the gate record of each is the history.
"""

from __future__ import annotations

from typing import Any

import pytest

from orchestrator.application.rules import standing
from orchestrator.application.rules.signals import VALID, run_admitted_signals
from orchestrator.application.use_cases.signal_effect import Effect
from orchestrator.application.use_cases.signal_run import signal_run
from orchestrator.application.use_cases.standing_rules import keeps_standing, revoke
from orchestrator.domain.errors import Conflict
from orchestrator.domain.ids import new_id
from orchestrator.domain.values import Signal, StandingRule
from tests.unit.application.writer_fixtures import EPIC_PLAN, World, a_world, build_run
from tests.unit.fakes.clock import EPOCH

BUILD = "stories[0].build"
WORDS = "A test pinning changed behaviour is updated by replacing its assertions."


def blocked(**over: Any) -> World:
    return a_world(
        "needs_you",
        EPIC_PLAN,
        {BUILD: "blocked"},
        park_kind="blocked",
        park_path=BUILD,
        park_reason="may I edit this test?",
        park_seq=1,
        **over,
    )


def a_rule(text: str = WORDS) -> StandingRule:
    return StandingRule(id=new_id(), text=text, path=BUILD, at=EPOCH)


def answer(world: World, **payload: Any) -> None:
    body = {"mode": "restart", **payload}
    signal_run(world.signal_ports, world.run.id, Signal(kind="answer", payload=body))


def revoke_signal(world: World, rule_id: object) -> None:
    signal = Signal(kind="revoke_rule", payload={"rule_id": str(rule_id)})
    signal_run(world.signal_ports, world.run.id, signal)


# ── keeping an answer ─────────────────────────────────────────────────────────


def test_a_standing_answer_is_applied_and_kept_on_the_run() -> None:
    world = blocked()

    answer(world, text=f"  {WORDS} ", standing=True)

    run = world.stored_run()
    [rule] = run.standing_rules
    assert (rule.text, rule.path, rule.at) == (WORDS, BUILD, world.clock.now())
    assert run.status == "running"
    assert world.status_of(BUILD) == "queued"
    [record] = world.records()
    assert (record.event, record.payload["standing"]) == ("answer", True)


def test_a_later_standing_answer_is_appended_after_the_earlier_ones() -> None:
    earlier = a_rule("earlier")
    world = blocked(standing_rules=(earlier,))

    answer(world, text=WORDS, standing=True)

    assert [rule.text for rule in world.stored_run().standing_rules] == ["earlier", WORDS]


@pytest.mark.parametrize("flag", [None, False, "yes", 1])
def test_only_a_literal_true_keeps_the_answer(flag: object) -> None:
    world = blocked()
    payload: dict[str, Any] = {"text": WORDS}
    if flag is not None:
        payload["standing"] = flag

    answer(world, **payload)

    assert world.stored_run().standing_rules == ()
    assert world.status_of(BUILD) == "queued"


def test_a_standing_answer_without_words_is_refused_before_anything_is_written() -> None:
    world = blocked()

    with pytest.raises(Conflict, match=standing.NO_TEXT):
        answer(world, text="   ", standing=True)

    assert world.records() == []
    assert world.stored_run().status == "needs_you"
    assert world.status_of(BUILD) == "blocked"


def test_the_wrapper_leaves_a_plain_answer_to_the_wrapped_effect() -> None:
    world = blocked()
    own = Effect(run_update={"pause_requested": False})

    signal = Signal(kind="answer", payload={"text": WORDS})
    effect = keeps_standing(lambda *_: own)(world.ports, world.run, [], None, signal)

    assert effect is own


def test_revoke_on_its_own_leaves_the_status_alone() -> None:
    rule = a_rule()
    world = blocked(standing_rules=(rule,))
    signal = Signal(kind="revoke_rule", payload={"rule_id": str(rule.id)})

    effect = revoke(world.ports, world.stored_run(), [], None, signal)

    assert (effect.run_update, effect.resume) == ({"standing_rules": ()}, False)


# ── revoking one ──────────────────────────────────────────────────────────────


def test_revoke_removes_the_named_rule_and_moves_nothing_else() -> None:
    kept, gone = a_rule("kept"), a_rule("gone")
    world = blocked(standing_rules=(kept, gone))

    revoke_signal(world, gone.id)

    run = world.stored_run()
    assert run.standing_rules == (kept,)
    assert (run.status, run.park_kind, run.park_seq) == ("needs_you", "blocked", 1)
    assert world.status_of(BUILD) == "blocked"
    assert world.engine.calls == []
    [record] = world.records()
    assert (record.event, record.actor, record.text) == (
        "revoke_rule",
        "operator",
        "standing rule revoked by the operator",
    )


def test_revoke_is_admitted_on_a_running_run() -> None:
    rule = a_rule()
    world = a_world("running", EPIC_PLAN, {BUILD: "running"}, standing_rules=(rule,))

    revoke_signal(world, rule.id)

    assert world.stored_run().standing_rules == ()
    assert world.stored_run().status == "running"
    assert world.engine.calls == []


def test_an_id_the_run_does_not_hold_is_refused() -> None:
    world = blocked(standing_rules=(a_rule(),))

    with pytest.raises(Conflict, match="signal revoke_rule invalid"):
        revoke_signal(world, new_id())

    assert len(world.stored_run().standing_rules) == 1
    assert world.records() == []


def test_a_finished_run_admits_no_revoke() -> None:
    rule = a_rule()
    world = a_world("done", EPIC_PLAN, {}, standing_rules=(rule,))

    with pytest.raises(Conflict):
        revoke_signal(world, rule.id)


def test_revoke_is_a_request_the_stop_does_not_offer_as_an_action() -> None:
    rule = VALID["revoke_rule"]

    assert (rule.run_event, rule.operator_action) == (None, False)


# ── what the Run offers ───────────────────────────────────────────────────────


def test_a_run_holding_a_rule_offers_revoke_last() -> None:
    run = build_run("running", standing_rules=(a_rule(),))

    assert run_admitted_signals(run, None) == ("pause", "cancel", "revoke_rule")


def test_a_run_holding_no_rule_does_not_offer_it() -> None:
    assert "revoke_rule" not in run_admitted_signals(build_run("running"), None)


def test_a_session_or_a_finished_run_does_not_offer_it() -> None:
    rules = (a_rule(),)

    assert "revoke_rule" not in run_admitted_signals(
        build_run("needs_you", standing_rules=rules, park_kind="blocked", senior_session=True),
        "agent",
    )
    assert run_admitted_signals(build_run("done", standing_rules=rules), None) == ()
