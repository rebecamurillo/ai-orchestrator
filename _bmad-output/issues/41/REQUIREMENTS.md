---
ui: no
---

# Issue #41: show the figure the budget check uses on the Run

## Problem

An Operator (or an API/MCP client) watching a capped Run cannot see how close the Run is to a budget stop. The only spend figure a Run payload carries, `spend_usd`, is not the figure the budget check compares against the budget.

- The displayed figure, `run.spend_usd`, is the sum of each attempt's `cost_usd`. It is gateway-first, and an unsettled attempt carries the harness figure (`backend-api/src/orchestrator/application/use_cases/spend.py`).
- The budget check reads `run.gate_spend_usd` (`backend-api/src/orchestrator/application/rules/budget.py:26-28`, `figure()`). This is the sum, per attempt, of the higher of the settled gateway figure and the harness money figure (`application/use_cases/spend_figures.py`). `budget_raise` is validated against the same figure (`application/rules/signals_table.py`).
- `gate_spend_usd` is stored on the Run (`domain/entities/run.py:71`, `infrastructure/db/models/run.py:127`), but no API payload carries it. `RunSummaryOut` has `spend_usd` and nothing else (`api/schemas/runs.py:127`, filled at `:160`). `RunDetailSummaryOut` inherits from it (`api/schemas/run_views.py:106`), so the detail's `run` field lacks the figure too.

The two figures differ whenever an attempt's harness figure is above its settled gateway figure. They also differ after a gateway re-read, which updates the gate figure but not `spend_usd`, and on Runs whose attempts were stored before #38 with session-cumulative harness costs. In the report, the alert read "budget $106.23 / $100.00" while every read showed $50.27. Today the budget figure appears only in the alert sentence, so a budget stop cannot be predicted from any read, and a raise sized from `spend_usd` can be too small.

The Operator's decision of 2027-01-01, recorded in the issue: expose the budget check's figure as one read-only field on the Run, beside `spend_usd`, and leave the budget rule unchanged.

## Requirements

- **R-1.** Every Run read that carries `spend_usd` also carries `gate_spend_usd`, with the same value the budget check compares against the Run's budget at the moment of the read. This covers the Run list items, the single Run read, the Run returned by signal endpoints, and the detail's `run` field.
- **R-2.** `gate_spend_usd` is a USD money value in the same decimal-string format as `spend_usd`. A Run with no recorded spend reads `gate_spend_usd` as zero, in the same format `spend_usd` uses for zero.
- **R-3.** `gate_spend_usd` is read-only. No request body accepts it, and no existing field changes meaning or value.
- **R-4.** `gate_spend_usd` and `spend_usd` are reported independently. When an attempt's harness money figure is above its settled gateway figure, the two fields show different values, each equal to its own computation.
- **R-5.** The published API contract (`contracts/openapi.json`) declares `gate_spend_usd` on the Run summary schema, and the web-client's generated API types are regenerated from it in the same change. The web-client's existing type check and unit tests pass without edits to existing test files.

## Acceptance criteria

- **AC-1 (R-1, R-4): integration (backend API unit test with the shared fakes).** Given a Run with one attempt whose settled gateway cost is $1.00 and whose harness money figure is $3.00, when `GET /api/v1/runs/{id}` is called, then `spend_usd` is `"1.00"` in the existing money format and `gate_spend_usd` equals the value `rules/budget.figure(run)` returns for that Run, which differs from `spend_usd`.
- **AC-2 (R-1): integration.** Given the same Run, when the Run list (`GET /api/v1/runs`) and the Run detail (`GET /api/v1/runs/{id}/detail`, its `run` field) are read, then each carries `gate_spend_usd` with the same value as AC-1.
- **AC-3 (R-1): integration.** Given a Run parked on budget, when a signal endpoint that returns the Run summary is called, then the response carries `gate_spend_usd` equal to the figure named in the budget alert's reason.
- **AC-4 (R-2): integration.** Given a newly created Run with no attempts, when it is read through `GET /api/v1/runs/{id}`, then `spend_usd` and `gate_spend_usd` are both zero and serialised as identical strings.
- **AC-5 (R-3): unit.** Given the Run summary response model, when a Run entity whose `gate_spend_usd` is `Decimal("12.345")` is mapped, then the output's `gate_spend_usd` is serialised by the same money serialiser as `spend_usd`, and no input schema (`RunIn`, `RunLabelIn`, signal bodies) declares a `gate_spend_usd` property.
- **AC-6 (R-5): unit (contract check in `make openapi` / `make lint`).** Given the change is applied, when `make openapi` runs, then `contracts/openapi.json` lists `gate_spend_usd` as a string property of `RunSummaryOut`, and the regenerated `web-client/src/api/schema.d.ts` shows no drift.
- **AC-7 (R-5): unit (web-client).** Given the regenerated types, when `make lint` (tsc) and `make test` (vitest) run in web-client, then both pass with no existing test file modified.

## Out of scope

- Any change to how `spend_usd` or `gate_spend_usd` is computed, to the budget rule, to `budget_raise` validation, or to the budget alert text.
- Any web-client display change. This includes the budget-raise field's pre-filled value (`web-client/src/lib/run/budget.ts`).
- Making `reread_gateway_for_run` also update `spend_usd`.
- Recomputing or migrating Runs whose attempts were stored with session-cumulative costs before #38. They keep their stored figures.
- Why some attempts stay `cost_provisional`, and the unexplained gap between the issue's reconstruction ($103.4) and the alert ($106.23).
- Garden (`dashboard/`) and the overview endpoint.

## Decisions taken without the author

- **Field name is `gate_spend_usd`:** it matches the stored column and the name the issue's final comment uses.
- **The field is on `RunSummaryOut`, so it reaches every payload built from it** (list, single read, signal responses, detail `run`). This is the simplest consistent place, and the issue names this model.
- **The field is always present in responses, but the generated TypeScript type may mark it optional** (the `drop_default` pattern already used for `park_seq` and `pause_requested`). About 30 existing web-client test fixtures build Run objects without it. A required type would force edits to protected test files with no display behaviour change behind them (hard rule 1).
- **`gate_spend_usd` is not nullable:** the stored column defaults to zero and is never null (`infrastructure/db/repositories/runs.py:79`).
- **The MCP surface gains the field wherever it returns the Run summary model, with no separate work:** this follows from R-1 and needs no new tool.
- **No documentation prose change beyond the generated contract:** the field is self-describing beside `spend_usd`. A one-line schema description (the budget check's figure) is enough.

## Ignored from the issue

Nothing. The issue's "To confirm" questions were answered in its own comments and are not product requirements. The two left unanswered (provisional attempts and the $106.23 gap) are listed under Out of scope.
