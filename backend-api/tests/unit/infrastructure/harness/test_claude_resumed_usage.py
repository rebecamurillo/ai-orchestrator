"""A resumed Claude session prices each invocation on its own (issue #32, 2026-11-29).

On `claude -p --resume`, the result frame's `modelUsage` and `total_cost_usd` count the whole
session so far; `model_usage_since_last_result` counts only what ran since the previous result
frame. The committed `claude_resumed_turn.jsonl` is the second invocation of a real two-turn
session: the first cost 0.2702512 USD, this one 0.009156 USD, and its `modelUsage` reports the
0.2794072 USD sum of both.
"""

# ruff: noqa: PLR2004

from __future__ import annotations

import json
from decimal import Decimal
from pathlib import Path
from typing import Any

from structlog.testing import capture_logs
from tests.unit.fakes.process import FakeProcessRunner

from orchestrator.domain.entities.attempt import Attempt
from orchestrator.domain.entities.facts import AttemptFacts
from orchestrator.domain.ids import new_id
from orchestrator.domain.ports.harness import HarnessUsage
from orchestrator.infrastructure.harness.claude.adapter import ClaudeHarness
from orchestrator.infrastructure.harness.claude.facts import MISMATCH, ClaudeLogFacts
from orchestrator.infrastructure.harness.claude.result import (
    invocation_model_usage,
    result_frames,
    usage_in,
)
from orchestrator.infrastructure.settings import Settings

FIXTURES = Path(__file__).parents[2] / "fixtures"
RESUMED = FIXTURES / "claude_resumed_turn.jsonl"
FRESH = FIXTURES / "claude_attempt_log.jsonl"
MODEL = "claude-opus-5-5"
TURN_COST = Decimal("0.009156000000000001")
SESSION_COST = Decimal("0.2794072")


def _facts(path: Path) -> AttemptFacts:
    attempt = Attempt(
        id=new_id(), run_id=new_id(), step_run_id=new_id(), n=2, status="done", harness="claude"
    )
    return ClaudeLogFacts().extract(attempt, str(path))


def _by_class(facts: AttemptFacts) -> dict[str, list[Any]]:
    rows: dict[str, list[Any]] = {}
    for u in facts.usage:
        rows.setdefault(u.usage_class, []).append(u)
    return rows


def test_a_resumed_turn_records_its_own_cost_not_the_session_total() -> None:
    money = _by_class(_facts(RESUMED))["money"]
    assert [(u.model, u.usd) for u in money] == [(MODEL, TURN_COST)]


def test_a_resumed_turn_records_its_own_tokens_split_by_conversation() -> None:
    rows = _by_class(_facts(RESUMED))
    tokens = {name: sum(u.tokens for u in rows[name]) for name in rows if name != "money"}
    assert tokens == {
        "input_uncached": 4,
        "cache_read": 44940,
        "cache_write_5m": 0,
        "cache_write_1h": 9,
        "output": 4,
        "thinking": 0,
    }
    assert {u.conversation for u in rows["cache_read"]} == {"main"}


def test_a_resumed_turn_logs_no_split_mismatch() -> None:
    with capture_logs() as logs:
        _facts(RESUMED)
    assert [e for e in logs if e["event"] == MISMATCH] == []


def test_the_extractor_version_changes_with_the_per_invocation_read() -> None:
    assert ClaudeLogFacts.version == 3


def test_later_result_frames_of_one_invocation_add_their_own_slices() -> None:
    frames = [
        {"type": "result", "modelUsage": {"m": {"costUSD": 1.0}},
         "model_usage_since_last_result": {"m": {"outputTokens": 3, "costUSD": 0.25}}},
        {"type": "result", "modelUsage": {"m": {"costUSD": 1.0}},
         "model_usage_since_last_result": {}},
        {"type": "result", "modelUsage": {"m": {"costUSD": 1.5}},
         "model_usage_since_last_result": {
             "m": {"outputTokens": 2, "costUSD": 0.5},
             "n": {"outputTokens": 7, "contextWindow": 1000, "provider": "firstParty"},
         }},
    ]  # fmt: skip
    assert invocation_model_usage(frames) == {
        "m": {"outputTokens": 5, "costUSD": "0.75"},
        "n": {"outputTokens": 7},
    }


def test_a_cli_without_the_slice_field_falls_back_to_the_last_model_usage() -> None:
    frames = [
        {"type": "result", "modelUsage": {"m": {"costUSD": 1.0}}},
        {"type": "result", "modelUsage": {"m": {"costUSD": 2.0}}},
    ]
    assert invocation_model_usage(frames) == {"m": {"costUSD": 2.0}}
    assert invocation_model_usage([]) == {}


def test_a_fresh_invocation_reads_the_same_as_before() -> None:
    frames = result_frames(FRESH.read_text())
    assert len(frames) == 3
    summed = invocation_model_usage(frames)[MODEL]
    last = frames[-1]["modelUsage"][MODEL]
    assert summed["outputTokens"] == last["outputTokens"]
    assert Decimal(summed["costUSD"]) == Decimal(str(last["costUSD"]))


def test_harness_usage_of_a_resumed_turn_is_priced_at_the_turn() -> None:
    assert usage_in(RESUMED.read_text()) == HarnessUsage(
        tokens_in=4, tokens_out=4, cost_usd=TURN_COST
    )


def test_harness_usage_without_the_slice_field_keeps_total_cost_usd() -> None:
    usage = {"input_tokens": 1, "output_tokens": 2}
    frame = {"type": "result", "total_cost_usd": 0.5, "usage": usage}
    assert usage_in(json.dumps(frame)) == HarnessUsage(
        tokens_in=1, tokens_out=2, cost_usd=Decimal("0.5")
    )


def test_harness_usage_of_an_incomplete_result_stays_none() -> None:
    frame = {"type": "result", "model_usage_since_last_result": {"m": {"costUSD": 0.1}}}
    assert usage_in(json.dumps(frame)) is None
    assert usage_in("") is None


def test_the_adapter_hands_back_the_turn_cost_of_a_resumed_session(
    env: dict[str, str], tmp_path: Path
) -> None:
    log_path = tmp_path / "logs" / "007-2.log"
    log_path.parent.mkdir(parents=True)
    log_path.write_text(RESUMED.read_text())
    harness = ClaudeHarness(FakeProcessRunner(), Settings())
    result = harness.resume(
        cwd=tmp_path,
        session_id="0199a1f2-7c3d-7b2a-9f21-0d1e2f3a4b5c",
        message="go on",
        env={},
        timeout_min=None,
        log_path=log_path,
    )
    assert result.usage is not None
    assert result.usage.cost_usd == TURN_COST
    assert result.raw_result is not None
    assert Decimal(str(result.raw_result["total_cost_usd"])) == SESSION_COST


# ---- the warning, when the check genuinely fails ----------------------------------------


def _assistant(mid: str, model: str, read: int) -> dict[str, Any]:
    usage = {
        "input_tokens": 1,
        "cache_read_input_tokens": read,
        "cache_creation": {"ephemeral_5m_input_tokens": 0, "ephemeral_1h_input_tokens": 0},
        "output_tokens": 1,
    }
    return {
        "type": "assistant",
        "message": {"id": mid, "model": model, "content": [], "usage": usage},
        "parent_tool_use_id": None,
        "timestamp": "2026-11-29T10:00:00.000Z",
    }


def _slice(**figures: Any) -> dict[str, Any]:
    return {"type": "result", "model_usage_since_last_result": {"m1": figures}}


def _warnings(tmp_path: Path, events: list[dict[str, Any]]) -> list[dict[str, Any]]:
    path = tmp_path / "log.jsonl"
    path.write_text("\n".join(json.dumps(e) for e in events) + "\n")
    with capture_logs() as logs:
        _facts(path)
    return [e for e in logs if e["event"] == MISMATCH]


def test_a_class_that_differs_logs_both_figures_and_the_recorded_one(tmp_path: Path) -> None:
    events = [
        _assistant("a", "m1", read=2),
        _slice(
            inputTokens=1,
            cacheReadInputTokens=7,
            cacheCreationEphemeral5mInputTokens=0,
            cacheCreationEphemeral1hInputTokens=0,
        ),
    ]
    [warning] = _warnings(tmp_path, events)
    assert warning["model"] == "m1"
    assert warning["usage_class"] == "cache_read"
    assert (warning["split"], warning["model_usage"]) == (2, 7)
    assert warning["recorded"] == "model_usage"


def test_a_model_missing_from_model_usage_logs_its_split_and_records_none(
    tmp_path: Path,
) -> None:
    events = [
        _assistant("a", "m1", read=2),
        _assistant("b", "other", read=5),
        _slice(
            inputTokens=1,
            cacheReadInputTokens=2,
            cacheCreationEphemeral5mInputTokens=0,
            cacheCreationEphemeral1hInputTokens=0,
        ),
    ]
    [warning] = _warnings(tmp_path, events)
    assert warning["model"] == "other"
    assert warning["usage_class"] == "all"
    assert warning["split"]["cache_read"] == 5
    assert warning["model_usage"] is None
    assert warning["recorded"] == "none"


def test_a_model_usage_without_a_cache_write_split_logs_both_figures(tmp_path: Path) -> None:
    events = [_assistant("a", "m1", read=2), _slice(inputTokens=1, cacheReadInputTokens=2)]
    [warning] = _warnings(tmp_path, events)
    assert warning["usage_class"] == "all"
    assert warning["split"]["cache_read"] == 2
    assert warning["model_usage"]["cache_read"] == 2
    assert warning["recorded"] == "model_usage"
