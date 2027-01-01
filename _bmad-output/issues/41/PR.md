# feat: show the budget check's spend figure on every Run read (#41)

## What changes

Every Run payload that carries `spend_usd` now also carries `gate_spend_usd`: the spend the budget check compares against `budget_usd`. It appears on the Run list items (`GET /api/v1/runs`), the single Run read (`GET /api/v1/runs/{id}`), the Run that signal endpoints return (`GET` and `POST /api/v1/runs/{id}/signals`), the detail's `run` field (`GET /api/v1/runs/{id}/detail`), and every other payload built from `RunSummaryOut`: `PATCH /runs/{id}`, `POST /runs`'s `run`, `GET /queue` items and the MCP tools that pass these bodies through.

- The value is `budget.figure(run)`, the same function the budget check uses, so a read shows the figure a budget stop will be decided on.
- It is a money string in the same six-decimal format as `spend_usd`. A Run with no spend reads `"0.000000"` for both.
- It is read-only. No request body declares it, and one sent in a body is ignored.
- `spend_usd` and every other existing field keep their meaning and value. The two figures differ when an attempt's harness money figure is above its settled gateway figure: one settled at $1.00 under a $3.00 harness figure reads `spend_usd: "1.000000"` and `gate_spend_usd: "3.000000"`.

The code change is one field and one mapping line in `backend-api/src/orchestrator/api/schemas/runs.py`. The rest of the diff is the regenerated contract (`contracts/openapi.json`, `RunSummaryOut` and `RunDetailSummaryOut`), the two regenerated `src/api/schema.d.ts` files (web-client and dashboard), and new tests. No web-client screen reads the field yet.

## Why

An Operator or API/MCP client watching a capped Run could not see how close it was to a budget stop. The only figure on the payload, `spend_usd`, is the sum of each attempt's gateway-first `cost_usd`. The budget check instead reads `run.gate_spend_usd`, the per-attempt maximum of the settled gateway figure and the harness money figure, and `budget_raise` is validated against that same figure. The stored column was on the Run but no API payload carried it. In the reported case the alert read "budget $106.23 / $100.00" while every read showed $50.27. A budget stop could not be predicted from any read, and a raise sized from `spend_usd` could be too small. The Operator decided on 2027-01-01, in the issue, to expose the check's figure as one read-only field beside `spend_usd` and to leave the budget rule unchanged.

## Decisions taken without the author

From REQUIREMENTS.md:

- **Field name `gate_spend_usd`.** It matches the stored column and the name the issue's final comment uses.
- **The field is on `RunSummaryOut`,** so it reaches every payload built from it (list, single read, signal responses, detail `run`) and the MCP answers that return those bodies, with no router change.
- **Always present in responses, optional in the generated TypeScript type** (`gate_spend_usd?: string`). It uses the `drop_default` pattern already used for `park_seq` and `pause_requested`: the property is not in `required` and declares no default. A required type would force edits to about 30 protected web-client fixtures that have no display change behind them (hard rule 1).
- **Not nullable.** The stored column defaults to zero and is never null. The type is `MoneyStr`, not `MoneyStr | None`.
- **No documentation prose** beyond the generated contract. The schema description reads "The spend the budget check compares against budget_usd."

Added by the spec (SPEC.md § Design, Decisions):

- **The value is computed through `budget.figure(run)`, not read from `run.gate_spend_usd`.** This way "the same value the budget check compares" holds by construction, whatever `figure` reads. The import is api → application, so layer direction is unchanged.
- **`RunEventsOut` (the long-poll change notice) is not changed.** It is a separate model, and R-1 does not list it.
- **The money format is `MoneyStr`'s six decimals.** AC-1's `"1.00"` reads as `"1.000000"`, and zero reads as `"0.000000"`.
- **The dashboard's `src/api/schema.d.ts` is regenerated too,** because its drift check in `make lint` covers the whole contract. No dashboard source reads `RunSummaryOut`, so Garden's behaviour does not change.
- No migration, no `DBOS_APPLICATION_VERSION` bump, no setting, and no change to `spend.py`, `spend_figures.py`, `rules/budget.py`, `rules/signals_table.py` or the budget alert text.

Added by the build: none. The implementation follows the spec as written, and the review (tier L) recorded 0 findings.

## Tests

All tests are new files. **No existing test file was changed** (`git diff --name-only origin/main` lists only the three files below under `tests/`).

Backend unit/integration (`make test`), `backend-api/tests/unit/test_run_gate_spend_router.py`, through `create_app` and an httpx ASGI transport with the shared fakes:

- AC-1: `test_the_run_read_answers_the_gate_figure_beside_the_spend`. One attempt settled at $1.00 under a $3.00 harness figure. `GET /runs/{id}` gives `spend_usd == "1.000000"` and `gate_spend_usd == f"{budget.figure(run):.6f}" == "3.000000"`, and the two differ.
- AC-2: `test_the_list_item_and_the_detail_run_carry_the_same_gate_figure`. The list item and the detail `run` carry the same value as the single read.
- AC-3: `test_the_signals_read_of_a_budget_park_answers_the_figure_the_park_names` and `test_a_budget_raise_answers_the_figure_the_park_names`. On a budget-parked Run, `GET /signals` and a `budget_raise` `POST /signals` answer `gate_spend_usd` equal to the figure in the park reason (`budget $9.00 / …`), which differs from `spend_usd`.
- AC-4: `test_a_run_with_no_attempts_reads_both_figures_as_zero`. Both read `"0.000000"`.

Backend unit (`make test`), `backend-api/tests/unit/test_run_gate_spend_read_model.py`:

- AC-5: `test_the_summary_serialises_the_gate_figure_as_money` (`Decimal("12.345")` → `"12.345000"`, the same serialiser as `spend_usd`, equal to `budget.figure`), `test_the_detail_run_carries_the_same_gate_figure`, `test_the_key_is_present_with_no_stop_pause_or_session` (parametrised over queued, running, done, failed and cancelled), `test_no_request_body_declares_the_gate_figure` (`RunIn`, `RunLabelIn`, `SignalIn`) and `test_a_run_request_ignores_a_sent_gate_figure`.
- AC-6: `test_the_exported_contract_lists_an_optional_string` and `test_the_committed_contract_lists_an_optional_string`. The property is a string, with no default and not in `required`, in both the built and the committed `contracts/openapi.json`. The `make openapi` drift gate and the `gen:api -- --check` gates in `make lint` cover the regenerated `schema.d.ts` files.
- AC-7: no new test. It is met by web-client `tsc` (`make lint`) and vitest (`make test`) passing with no existing test file modified.

Backend e2e (`make e2e-api`), `backend-api/tests/e2e/test_run_gate_spend.py`, against the running stack with the scripted `fake` harness:

- AC-1: `test_ac1_the_single_run_read_carries_the_figure_the_budget_park_names`.
- AC-2: `test_ac2_the_list_item_and_the_detail_run_carry_the_same_figure`.
- AC-3: `test_ac3_the_signals_read_of_a_budget_park_carries_the_figure_in_the_reason` and `test_ac3_the_budget_raise_response_carries_the_figure_in_the_reason`.
- AC-4: `test_ac4_a_run_with_no_attempt_reads_both_figures_as_the_same_zero`. Checked on `POST /runs`'s answer and on the single, list, detail and signals reads.
- AC-5: `test_ac5_no_request_body_sets_the_figure`. `gate_spend_usd` sent in the `POST /runs` and `PATCH /runs/{id}` bodies is ignored.
- AC-6: `test_ac6_the_served_contract_declares_the_figure_as_an_optional_string`.
- The e2e lane does not cover AC-1's divergence (gateway $1.00 under harness $3.00), because the e2e stack settles no gateway spend for the fake harness. Only the unit test reaches it.

Commands that passed in this Run (implement and review markers): `make openapi` (a second run left no change), `make lint`, `make test`, `make coverage` (100 % of changed lines) and `make e2e-ui` (553 passed, 1 existing conditional skip).

## Not verified

- **`make e2e` as written did not pass in this Run's container. The cause is the environment, not this change.** The lead, acting for the Operator, ruled that the e2e gate is met by CI on this pull request before the manual merge, and it is not waived. The two causes are on `main` and are left for their own issues:
  1. `.dockerignore` excludes `.venv` only at the build-context root. The worktree's `backend-api/.venv` is copied into the image, and the backend exits 127 at `alembic`.
  2. This session's container has its own `/work`, so `tests/e2e/helpers/gates_fixture.py::_either` writes fixture repos locally instead of into the aio-e2e backend's volume, and clone checks fail. On the plain run: 381 passed, 24 failed, 190 errors, with schemathesis passing.
- The new e2e file (7 tests) passed once against a disposable `aio-e2e` stack, but only with two local workarounds that are not in the repository: the host venv was moved aside during the image build, and a `/tmp` compose override bind-mounted `/work/e2e-fixtures`. The full e2e lane has not passed under an unmodified `make e2e`. Schemathesis passed within the failing plain run.
- No MCP tool call was made to observe the field in an MCP answer. That it appears there follows from the tools passing REST bodies through, and no command of this Run checked it.
- `make durability` was not run. The walker's step sequence is unchanged.
