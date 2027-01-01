---
status: done
---

## Auto Run Result

Status: done

Suite: the backend e2e lane (`backend-api/tests/e2e`, httpx against the running stack, `make e2e` / `make e2e-api`), in its own style: module fixtures on the gates fixture and the scripted `fake` harness, Runs cancelled at the end. No existing e2e test was changed.

Cases added, in `backend-api/tests/e2e/test_run_gate_spend.py`:

- AC-1 — `test_ac1_the_single_run_read_carries_the_figure_the_budget_park_names`: `GET /runs/{id}` on a Run parked `budget` after one dispatch answers `gate_spend_usd` as a six-place money string, equal to the spend the budget alert's reason names.
- AC-2 — `test_ac2_the_list_item_and_the_detail_run_carry_the_same_figure`: the `GET /runs` item and the `GET /runs/{id}/detail` `run` field carry the same value.
- AC-3 — `test_ac3_the_signals_read_of_a_budget_park_carries_the_figure_in_the_reason`: `GET /runs/{id}/signals` on the budget park answers the alert's figure.
- AC-3 — `test_ac3_the_budget_raise_response_carries_the_figure_in_the_reason`: the Run a `POST /runs/{id}/signals` `budget_raise` returns carries the same figure.
- AC-4 — `test_ac4_a_run_with_no_attempt_reads_both_figures_as_the_same_zero`: a Run parked `budget` before any dispatch reads `spend_usd == gate_spend_usd == "0.000000"` on `POST /runs`'s answer and on every read (single, list, detail, signals).
- AC-5 — `test_ac5_no_request_body_sets_the_figure`: `gate_spend_usd` sent in the `POST /runs` and `PATCH /runs/{id}` bodies is ignored, and the Run still reads zero.
- AC-6 — `test_ac6_the_served_contract_declares_the_figure_as_an_optional_string`: the served `/openapi.json` declares `RunSummaryOut.gate_spend_usd` as a string property with no default and not required.

Not added:

- AC-1's divergence (gateway figure $1.00 settled under a $3.00 harness figure, the two fields differing): the e2e stack settles no gateway spend for the fake harness, so only the unit test reaches it (`tests/unit/test_run_gate_spend_router.py`).
- AC-7 (web-client tsc and vitest): a unit gate only.

Run: 7 passed in 17.35s against a disposable `aio-e2e` stack, torn down with `down -v` after the run. Two local workarounds were needed, and neither is in the repository. (1) `backend-api/.venv` was moved out of the build context while the image built: `.dockerignore` excludes only the root `.venv`, so the host venv overwrote the image's venv and the entrypoint's `alembic` could not run (exit 127). (2) A compose override in /tmp bind-mounted `/work/e2e-fixtures` into the backend: this host has its own writable `/work`, so `GatesFixture` took its "on this host" route. A plain `make e2e` on this machine would hit both problems before reaching any test.
