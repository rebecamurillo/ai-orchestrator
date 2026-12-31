# fix: signal POST response omits the parked row's admitted signals (#107)

## Defect

A Run was parked `budget` over an `agent` row that had routed `blocked`. After the Operator sent
`budget_raise`, the Run stayed `needs_you` on the Question (AD-13, #47). The body of
`POST /api/v1/runs/{id}/signals` then listed `admitted_signals` without `answer`. A
`GET /api/v1/runs/{id}` made right after it did list `answer`. A client that acts on the POST body,
such as the MCP `send_signal` tool, decided the Run could not be answered.

The same mismatch hit every signal that leaves the Run `needs_you` on a stop (`budget_raise` held
over a `blocked`/`checkpoint` row, `session_end`, `terminal_release`, `revoke_rule` at a stop). In
those cases the POST body:

- dropped kinds restricted to a row kind (`answer`);
- offered `skip_step` where the row's status does not allow it;
- dropped `skip_epic` on a one-epic plan.

## Root cause

`backend-api/src/orchestrator/api/routers/signals.py:82` (before the fix) mapped the signalled Run
with `RunSummaryOut.of(outcome.run)`, so it got the list view's defaults: `park_row_kind=None`,
`park_row_status=None` and `rows=()`. `run_admitted_signals` → `_stop_offer`
(`application/rules/signals.py:263`) then filtered the table with `row_kind == ""`, so
`VALID["answer"]` (`row_kinds={"agent"}`) fell out. `_skippable` had no row status to remove
`skip_step` with, and had no rows to recognise a one-epic plan. `GET /runs/{id}`
(`api/routers/run.py:150-157`) looks the parked row up first and passes all three inputs, which is
why the read and the POST disagreed.

## Fix

`post_signal` now takes the `run_read_ports` dependency. After `handle_signal` returns (its writer
unit of work has committed by then), it reads the Run's rows with `run_rows`, finds the parked row
with `park_row_in`, and maps with
`RunSummaryOut.of(run, park_row_kind=…, park_row_status=…, rows=rows)`. That is the call
`GET /runs/{id}` makes. The change is confined to `api/`. The signal table, statuses and the
`RunSummaryOut` schema are unchanged, so `contracts/openapi.json` does not change.

## Tests

- **Reproduction:** `backend-api/tests/unit/test_signal_response_admitted.py`, run by
  `_bmad-output/issues/107/repro.sh`. It drives the router over httpx ASGI with the shared fakes:
  - a `budget_raise` above spend over a `blocked` agent row parked `budget`;
  - a `session_end` closing a senior session at a `blocked` agent stop.

  Each asserts the POST body is `needs_you`, that it admits `answer` (case 1), and that it equals
  the `admitted_signals` of a `GET /runs/{id}` made right after it. With the production change
  reverted, both tests fail: `assert 'answer' in ['skip_step', 'skip_story', 'cancel']`. With the
  change in place, both pass.
- **Existing test changed:**
  `backend-api/tests/unit/test_session_router.py::test_the_close_refuses_then_releases_once_the_edit_is_confirmed`.
  It pinned the old list-view answer `["skip_step", "skip_story", "cancel"]` in the `session_end`
  POST body. Issue #107 declares the change in ANALYSIS.md § Blast radius. The revision replaces
  that one assertion and its comment with the full list
  `["answer", "skip_step", "skip_story", "skip_epic", "cancel"]`, and adds an equality check
  against a `GET /runs/{id}` made afterwards. The new assertions are stronger than the one they
  replace. The comment names issue #107 and 2026-12-31. This is a protected test file, so the
  AD-17 `protected_path` park applies.
- **End to end (new):** `backend-api/tests/e2e/test_signal_response_admitted.py` uses the fake
  harness. It drives a Run to a `budget` park over story 1's `blocked` build row, sends
  `budget_raise` above spend, and asserts the POST body is `needs_you`, admits `answer`, and equals
  a following `GET /runs/{id}`. It cancels the Run at the end.
- `make lint`: exit 0.
- `make test`: exit 0, with these results:
  - backend: 16276 passed, 2 skipped;
  - web-client vitest: 4068 passed;
  - dashboard vitest: 929 passed.

## Not verified

- The new e2e case was not run. `make e2e` / `make e2e-api` need the disposable `aio-e2e` docker
  stack, and this Run did not start it. `make lint` checked the file (ruff, mypy).
- No test covers the read committing before the walker moves the Run on. In that window the rows
  come from a later read than `outcome.run`. Against Postgres, no command checked that the read
  session sees the signal's committed rows.
- `GET /runs/{id}/signals` still maps without `park_row_status`, so at a stop over a finished row
  it can offer `skip_step` where `GET /runs/{id}` does not. ANALYSIS.md puts this outside the
  issue's scope, and it is unchanged here.
- `make openapi` was not re-run in this review. The response schema is unchanged, and the fix run
  reported no drift.
