"""Reading why an `agent` attempt or a session turn failed (CAP-5; issue #89 A4).

The classification is `rules/provider_failure.py`'s and `rules/harness_failure.py`'s; this
module only decides when to ask and where to look. `agent_tail._route` and the conversation
turn's close (`use_cases/session_dispatch.py`) ask the same questions in the same order.

**An attempt that exited cleanly is never read**, so a `done` Story file with exit 0 and an
agent that wrote about rate limits cost nothing here. The log is read through the `LogReader`
port, its last lines only, and only when the result object named nothing.

**Every reason is redacted with the Run's Project values** (AD-34, issue #157). The result
object's text never passes the log reader, and the reason goes to the API, the alert and the
chat post, so the values are removed here, where each reason is made, in every form
`domain/redaction.redaction_forms` names. A context with no `run_env` has none to remove.
"""

from __future__ import annotations

from typing import Any

from orchestrator.application.rules import harness_failure, provider_failure
from orchestrator.application.steps.context import StepContext
from orchestrator.domain.ports.harness import HarnessResult
from orchestrator.domain.redaction import redact_all, redact_tree, redaction_forms
from orchestrator.domain.values import StepResult


def project_values(ctx: StepContext) -> tuple[str, ...]:
    """Every form of the Run's Project values, for `redact_all`; `()` without a `run_env`."""
    run_env = ctx.ports.run_env
    return redaction_forms(run_env.project.env_vars.values()) if run_env is not None else ()


def provider_reason(ctx: StepContext, result: HarnessResult) -> str | None:
    """The `provider error: …` or `gateway unreachable: …` sentence for a failed attempt,
    or `None` for any other. A credit or rate failure is named before a 5xx."""
    if not result.exit_code:
        return None
    raw, values = result.raw_result, project_values(ctx)
    found = provider_failure.from_raw(raw, values) or provider_failure.unreachable_from_raw(
        raw, values
    )
    if found is not None or ctx.ports.logs is None:
        return found
    tail = ctx.ports.logs.tail(str(result.log_path), provider_failure.LOG_LINES)
    return provider_failure.from_log(tail, values) or provider_failure.unreachable_from_log(
        tail, values
    )


def gateway_reason(ctx: StepContext, result: HarnessResult) -> str | None:
    """`harness_failure.gateway_unreachable` for this attempt (O-5), redacted."""
    tokens_out = result.usage.tokens_out if result.usage is not None else None
    return harness_failure.gateway_unreachable(result.raw_result, tokens_out, project_values(ctx))


def failure_reason(ctx: StepContext, result: HarnessResult) -> str | None:
    """Every classifier an `agent` row's route runs, in its order: a harness that never
    reached its model (O-5), then what `provider_reason` reads."""
    return gateway_reason(ctx, result) or provider_reason(ctx, result)


def redacted(result: StepResult, values: tuple[str, ...]) -> StepResult:
    """`result` with its reason, its park's reason and its verdict carrying none of `values`:
    a Story file's text is the agent's, and it becomes the stored park reason (AD-34, issue
    #163) or the stored and forwarded `spec-gate` verdict (issue #170)."""
    if not values:
        return result
    park = result.park
    if park is not None:
        park = park.model_copy(update={"reason": redact_all(park.reason, values)})
    verdict = result.verdict
    if verdict is not None:
        verdict = verdict.model_copy(
            update={
                "text": redact_all(verdict.text, values),
                "fields": verdict_fields(verdict.fields, values),
            }
        )
    return result.model_copy(
        update={"reason": redact_text(result.reason, values), "park": park, "verdict": verdict}
    )


def verdict_fields(fields: dict[str, Any], values: tuple[str, ...]) -> dict[str, Any]:
    """A verdict's fields with `values` removed where no reader routes on them.

    `initiative_next` routes on the list under the gate's `owners_key`, read from the stored
    fields, and that key is not known here. So the keys are kept (`redact_tree` never renames
    one) and a top-level list is kept as the agent wrote it: with any Project value, even
    `s`, the owners the initiative reads are the ones the gate named (issue #170)."""
    return {
        key: item if isinstance(item, list) else redact_tree(item, values)
        for key, item in fields.items()
    }


def redact_text(text: str | None, values: tuple[str, ...]) -> str | None:
    return None if text is None else redact_all(text, values)
