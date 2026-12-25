"""The two signal effects of standing rules (issue #99), beside `signal_effects.py`'s table.

`keeps_standing` wraps the `answer` effect: the answer moves its row exactly as before, and a
payload carrying `standing: true` also appends the answer's words to `run.standing_rules`
through the same `Effect.run_update` `signal_run` already applies (AD-8). `revoke` is
`revoke_rule`'s whole effect: one rule out, no row and no status moved.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import replace

from orchestrator.application.rules import standing
from orchestrator.application.use_cases.signal_effect import Effect, EffectFn
from orchestrator.application.use_cases.writers import WriterPorts
from orchestrator.domain.entities.run import Run
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.ids import new_id
from orchestrator.domain.values import Signal, StandingRule

#: The `Run` field both effects write.
STANDING_RULES = "standing_rules"


def keeps_standing(effect: EffectFn) -> EffectFn:
    """`effect`, plus the kept rule when the answer is marked standing."""

    def apply(
        ports: WriterPorts,
        run: Run,
        rows: Sequence[StepRun],
        park_row: StepRun | None,
        signal: Signal,
    ) -> Effect:
        applied = effect(ports, run, rows, park_row, signal)
        if not standing.is_standing(signal.payload):
            return applied
        # `validate` has refused a standing answer with no words before anything was written
        text = standing.standing_text(signal.payload)
        rule = StandingRule(id=new_id(), text=text, path=run.park_path, at=ports.clock.now())
        update = {**applied.run_update, STANDING_RULES: (*run.standing_rules, rule)}
        return replace(applied, run_update=update)

    return apply


def revoke(
    _ports: WriterPorts,
    run: Run,
    _rows: Sequence[StepRun],
    _row: StepRun | None,
    signal: Signal,
) -> Effect:
    """The named rule leaves the Run; `validate` has already refused an id that names none."""
    rule = standing.rule_named(run, signal.payload)
    return Effect(run_update={STANDING_RULES: standing.without(run, rule)}, resume=False)
