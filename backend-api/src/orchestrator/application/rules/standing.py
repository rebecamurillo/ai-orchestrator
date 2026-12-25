"""Standing rules (issue #99): an Operator answer kept for the rest of its Run.

A park answer reaches only the session that parked, so a rule meant for every later story —
"a test pinning behaviour the spec declares changed may be updated by replacement" — had to
be given again at every stop. An `answer` whose payload carries `standing: true` is applied
exactly as any answer is, and its text is also kept on `run.standing_rules`; every later
`agent` dispatch of the Run is told the list through the row's `standing` prompt clause
(`steps/agent_prompt.py`). `revoke_rule {rule_id}` removes one rule and moves nothing else.

Both writes are `signal_run`'s (AD-8): the list is a Run field the Operator changes, never a
status, and the gate record of each signal is the history of who added or removed what.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from typing import Any

from orchestrator.domain.entities.run import Run
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.statuses import SignalKind
from orchestrator.domain.values import Signal, StandingRule

#: The `answer` payload flag that keeps the answer for the rest of the Run.
STANDING_KEY = "standing"
#: The `revoke_rule` payload key naming the rule to remove.
RULE_ID_KEY = "rule_id"
#: The `answer` payload key the rule's words are read from.
TEXT_KEY = "text"

#: The signal that removes a rule (`domain/statuses.py`). `run_admitted_signals` lists it
#: while the Run holds a rule, so a client that sends only admitted kinds can revoke one.
REVOKE_RULE: SignalKind = "revoke_rule"

#: What a standing answer with no words is refused with (409, before anything is written):
#: there is nothing to keep.
NO_TEXT = "a standing answer needs text"


def is_standing(payload: Mapping[str, Any]) -> bool:
    """Only a literal `true` keeps an answer: `"yes"` or `1` from a hand-written body does not."""
    return payload.get(STANDING_KEY) is True


def standing_text(payload: Mapping[str, Any]) -> str:
    """The rule's words: the answer's text, stripped."""
    return str(payload.get(TEXT_KEY) or "").strip()


def has_text_if_standing(
    _run: Run, _row: StepRun | None, signal: Signal, _rows: Sequence[StepRun]
) -> bool:
    """`answer`'s `extra`: a standing answer carries words to keep; any other answer passes."""
    return not is_standing(signal.payload) or bool(standing_text(signal.payload))


def rule_named(run: Run, payload: Mapping[str, Any]) -> StandingRule | None:
    """The stored rule `payload.rule_id` names, or `None`."""
    wanted = str(payload.get(RULE_ID_KEY) or "")
    return next((rule for rule in run.standing_rules if str(rule.id) == wanted), None)


def names_a_rule(run: Run, _row: StepRun | None, signal: Signal, _rows: Sequence[StepRun]) -> bool:
    """`revoke_rule`'s `extra`: the id names one of this Run's rules."""
    return rule_named(run, signal.payload) is not None


def without(run: Run, rule: StandingRule | None) -> tuple[StandingRule, ...]:
    """The Run's rules with `rule` removed, in their order."""
    return tuple(entry for entry in run.standing_rules if entry != rule)
