"""Reading why an `agent` attempt or a session turn failed (CAP-5; issue #89 A4).

The classification is `rules/provider_failure.py`'s and `rules/harness_failure.py`'s; this
module only decides when to ask and where to look. `agent_tail._route` and the conversation
turn's close (`use_cases/session_dispatch.py`) ask the same questions in the same order.

**An attempt that exited cleanly is never read**, so a `done` Story file with exit 0 and an
agent that wrote about rate limits cost nothing here. The log is read through the `LogReader`
port, its last lines only, and only when the result object named nothing.
"""

from __future__ import annotations

from orchestrator.application.rules import harness_failure, provider_failure
from orchestrator.application.steps.context import StepContext
from orchestrator.domain.ports.harness import HarnessResult


def provider_reason(ctx: StepContext, result: HarnessResult) -> str | None:
    """The `provider error: …` or `gateway unreachable: …` sentence for a failed attempt,
    or `None` for any other. A credit or rate failure is named before a 5xx."""
    if not result.exit_code:
        return None
    raw = result.raw_result
    found = provider_failure.from_raw(raw) or provider_failure.unreachable_from_raw(raw)
    if found is not None or ctx.ports.logs is None:
        return found
    tail = ctx.ports.logs.tail(str(result.log_path), provider_failure.LOG_LINES)
    return provider_failure.from_log(tail) or provider_failure.unreachable_from_log(tail)


def failure_reason(ctx: StepContext, result: HarnessResult) -> str | None:
    """Every classifier an `agent` row's route runs, in its order: a harness that never
    reached its model (O-5), then what `provider_reason` reads."""
    tokens_out = result.usage.tokens_out if result.usage is not None else None
    unreachable = harness_failure.gateway_unreachable(result.raw_result, tokens_out)
    return unreachable or provider_reason(ctx, result)
