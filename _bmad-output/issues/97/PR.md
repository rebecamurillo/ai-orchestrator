# fix: a spent budget dispatched the harness with `--max-budget-usd 0.00` (#97)

## Defect

A Run with less than one cent of budget left still started Claude Code. The claude adapter
passed `--max-budget-usd 0.00`, and Claude Code 2.1.355 rejected it before doing anything:
`--max-budget-usd must be a number greater than 0`. The attempt exited 1 and was recorded
`error` with no cost. The Run stopped as it would on a harness crash, not on its budget.

## Root cause

`backend-api/src/orchestrator/application/steps/agent.py:162-166` (`AgentExecutor.execute`) on
`origin/main`: the agent step went from orphan control to `_prepare` and `_dispatch` without
reading the budget. The remainder `run.budget_usd - budget.figure(run)`
(`application/steps/agent_env.py:38-40`, no floor) went straight to the harness. The only
`budget` park the `agent` kind had came after an attempt (`agent_tail.py:237`). It used
`budget.check` (`application/rules/budget.py:33-36`), which parks only when spend is strictly
over budget. A Run whose spend equalled its budget, or sat less than a cent under it, was never
parked. The claude adapter's `render_budget` (`infrastructure/harness/claude/adapter.py:346-348`)
rounds every remainder under one cent, and every remainder of zero or less, down to `"0.00"`.

The session and consult refusals had the same gap. They refused only a remainder `<= 0`:
`use_cases/session_checks.py:130`, `use_cases/session_turn.py:155`,
`use_cases/session_retry.py:74` and `steps/agent_consult.py:216-218`. A remainder between 0
and 0.01 got through.

## Fix

- `application/rules/budget.py`: `MIN_DISPATCH = Decimal("0.01")`, the claude adapter's own
  precision. `exhausted(run)` is true when the Run has a budget and the budget minus the gate
  figure is under `MIN_DISPATCH`. `check` and `forced` are unchanged.
- `application/steps/agent_env.py`: `spent(ctx)` returns the `budget.forced` park as a
  `StepResult(status="error")` when the Run is exhausted.
- `application/steps/agent.py`: `execute` calls `agent_env.spent(ctx)` after orphan control and
  before `_prepare`. No WIP or prepare commit is placed, no attempt is marked started, and no
  harness starts. A `budget_raise` over that park re-queues the `error` row (AD-13).
- Session start, message and retry (`session_checks.py`, `session_turn.py`, `session_retry.py`)
  and the consult (`agent_consult.py`) refuse with `budget.exhausted(run)`. Their messages are
  unchanged: `409 no remaining budget` for a session, `consult failed: no remaining budget`
  for a consult.
- The claude adapter is unchanged. Its `"0.00"` rendering remains its own guard, and the
  application no longer reaches it.

## Tests

Reproduction (`sh _bmad-output/issues/97/repro.sh`):
- `backend-api/tests/unit/application/steps/test_agent_spent_budget.py`: an `agent` row with
  0, 0.004 or a negative remainder starts no harness, marks no attempt started and parks
  `budget`. A control case shows a one-cent remainder still dispatches with `0.01`.
- `backend-api/tests/unit/application/test_session_sub_cent_refusals.py`: session start,
  message and retry with 0.004 left are refused `no remaining budget`.
- `backend-api/tests/unit/application/test_consult_sub_cent_budget.py`: a consult with 0.004
  left starts no senior and fails closed.
- With the production change reverted: 7 failed, 1 passed (the control). With it: 8 passed.

Other new tests:
- `backend-api/tests/unit/application/test_budget_rule_exhausted.py`: `exhausted` for no
  budget, at a cent or more, and at zero, under a cent and negative.
- `backend-api/tests/e2e/test_budget_spent_dispatches_nothing.py` (end to end): a Run created
  with `budget_usd: "0.005"` parks `budget` on story 1's build row. The row is `error`, spend
  and tokens are 0, and `budget_raise` is offered.

Existing tests revised. The declared behaviour change is issue #97's: a Run whose gate figure
leaves less than one cent stops on `budget` before any dispatch.
- `backend-api/tests/e2e/test_budget_raise.py` and
  `fixtures/gates-repo/.fake-harness/1/attempt-1.yaml` (declared in ANALYSIS.md). The old
  `STARTING_BUDGET = "0.005"` left under a cent, so the first dispatch no longer happens.
  - Old set-up: `STARTING_BUDGET = "0.005"`, `SECOND_BUDGET = "0.02"`, first cost `"0.01"`.
  - New set-up: `"0.015"`, `"0.03"`, first cost `"0.02"`.
  - Assertions are unchanged, and the comments name issue #97 and 2026-12-31. No other e2e
    test reads that fixture's cost.
- `backend-api/tests/unit/application/test_consult_offer.py::test_a_blocked_stop_that_is_also_over_budget_parks_as_today`
  (approved by the lead for the Operator, 2026-12-31).
  - Old set-up: `a_run(budget_usd=Decimal("1.00"), spend_usd=Decimal("0"))`. The fixture's
    default `gate_spend_usd=2.50` put the Run over budget before the dispatch.
  - New set-up: the same call with `gate_spend_usd=Decimal("0")` added.
  - Assertions are unchanged. The dispatch itself still overspends ($5.00 scripted).
- `backend-api/tests/unit/application/test_consult_review_offer.py::test_a_hit_whose_own_dispatch_overspent_parks_with_the_budget_on_top`
  (approved by the lead for the Operator, 2026-12-31).
  - Old and new set-up: the same change as above.
  - Assertions are unchanged. The dispatch itself still overspends ($5.00 scripted).

Results:
- `make lint`: passed.
- `make test`: passed. Backend: 16289 passed, 2 skipped. web-client: 4068 passed. dashboard:
  929 passed.

## Not verified

- `make e2e` was not run, so neither `test_budget_spent_dispatches_nothing.py` nor the revised
  `test_budget_raise.py` has been executed against a stack.
- No run against the real Claude Code CLI. The unit tests stop at the `Harness` port, and the
  e2e case uses the fake harness, which accepts `0.00`.
- Why the gate figure exceeded the displayed spend in the reported Run is the two-figures
  question of #41. This change does not address it.
- A session turn's budget is checked when the turn is enqueued. If spend changes between
  enqueue and dispatch (`session_dispatch.py`), that case is not covered here.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
