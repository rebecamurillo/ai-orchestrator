---
status: done
review_tier: L
followup_review_recommended: false
baseline_revision: 0ccf6259e3af776070b8a8ee9a13aec7c7275ad2
size: L
story: 1
date: 2027-01-01
context:
  - AGENTS.md
  - backend-api/AGENTS.md
  - web-client/AGENTS.md
  - _bmad-output/issues/41/SPEC.md
  - _bmad-output/issues/41/REQUIREMENTS.md
  - backend-api/src/orchestrator/api/schemas/runs.py
  - backend-api/src/orchestrator/api/schemas/common.py
  - backend-api/src/orchestrator/application/rules/budget.py
  - backend-api/src/orchestrator/api/schemas/run_views.py
  - backend-api/src/orchestrator/tools/export_openapi.py
  - backend-api/tests/unit/test_signal_response_admitted.py
  - backend-api/tests/unit/application/test_record_attempt_spend_figures.py
  - backend-api/tests/unit/application/writer_fixtures.py
  - backend-api/tests/unit/test_run_detail_router.py
  - backend-api/tests/unit/test_runs_schemas.py
---
# Run reads carry gate_spend_usd, the figure the budget check compares

<intent-contract>
## Intent
**Run reads carry gate_spend_usd, the figure the budget check compares**

RunSummaryOut gains a read-only gate_spend_usd field (MoneyStr, default zero, drop_default
so the generated type marks it optional). RunSummaryOut.of fills it from
rules/budget.figure(run). No input schema gains the field, and no existing field changes
meaning or value. Done observably means the following.
AC-1: GET /api/v1/runs/{id} on a Run whose attempt settled at $1.00 on the gateway with a
$3.00 harness figure answers spend_usd "1.000000" and gate_spend_usd equal to
budget.figure(run) ("3.000000"), two different values.
AC-2: the Run list item and the detail's run field carry the same gate_spend_usd.
AC-3: on a Run parked on budget, GET and POST /api/v1/runs/{id}/signals answer
gate_spend_usd equal to the figure named in the budget park reason.
AC-4: a Run with no attempts reads spend_usd and gate_spend_usd as the identical string
"0.000000".
AC-5: the field is serialised by the same MoneyStr serialiser as spend_usd
(Decimal("12.345") -> "12.345000"), and RunIn, RunLabelIn and SignalIn declare no
gate_spend_usd property.
AC-6: make openapi lists gate_spend_usd as a string property of RunSummaryOut in
contracts/openapi.json; web-client/src/api/schema.d.ts and dashboard/src/api/schema.d.ts
are regenerated in the same change and gen:api --check shows no drift.
AC-7: make lint (web-client tsc and astro check) and make test (web-client vitest) pass
with no existing web-client test file modified.
make lint, make test, make coverage, make e2e and make e2e-ui pass. The new tests live in
backend-api/tests/unit/test_run_gate_spend_router.py and
backend-api/tests/unit/test_run_gate_spend_read_model.py, and no existing test file is
edited.

Done means every Run read built from `RunSummaryOut` (list, single, detail `run`, signal
GET/POST, label PATCH, create, queue, MCP pass-through) carries `gate_spend_usd` as a
six-decimal string equal to `budget.figure(run)`, alongside an unchanged `spend_usd`. No
request body accepts or stores it. The contract and both generated TypeScript files show the
new optional string property, with no drift. No existing test file, backend or web-client,
is edited.

## Acceptance criteria
- AC1: Given a Run whose one attempt was recorded with a settled gateway cost of 1.00 and a harness money figure of 3.00, When `GET /api/v1/runs/{id}`, Then the body has `spend_usd == "1.000000"`, `gate_spend_usd == f"{budget.figure(run):.6f}" == "3.000000"`, and the two differ.
- AC2: Given the same Run, When `GET /api/v1/runs` and `GET /api/v1/runs/{id}/detail`, Then the list item with that id and `body["run"]` of the detail both carry the same `gate_spend_usd` as AC1.
- AC3: Given a Run parked on budget (`park_kind="budget"`, `gate_spend_usd=9`, `spend_usd=4`, `budget_usd=5`, park reason from `budget.check(run).reason`), When `GET /api/v1/runs/{id}/signals` and `POST /api/v1/runs/{id}/signals` with a `budget_raise`, Then each answers `gate_spend_usd` whose two-decimal rendering is the first dollar figure of the park reason (`"budget $9.00 / …"`), and it differs from `spend_usd`.
- AC4: Given a Run with no attempts and default spend, When `GET /api/v1/runs/{id}`, Then `body["spend_usd"] == body["gate_spend_usd"] == "0.000000"`.
- AC5: Given a Run with `gate_spend_usd=Decimal("12.345")`, When `RunSummaryOut.of(run)` and `RunDetailSummaryOut.of_run(run, …)` are dumped in JSON mode, Then `gate_spend_usd == "12.345000"` (equal to `common._money_string(Decimal("12.345"))`), the key is present with no stop/pause/session; and Given `RunIn`, `RunLabelIn`, `SignalIn`, When their JSON schemas are read, Then none has a `gate_spend_usd` property, and a `RunIn` validated with an extra `gate_spend_usd` keeps no such attribute.
- AC6: Given `export_openapi.build_document()` and the committed `contracts/openapi.json`, When `components.schemas.RunSummaryOut` is read, Then `properties.gate_spend_usd.type == "string"`, the property has no `default`, and `gate_spend_usd` is not in `required`; and When `make lint` runs, Then the web-client and dashboard `gen:api -- --check` report no drift.
- AC7: Given the regenerated `web-client/src/api/schema.d.ts`, When `make lint` and `make test` run, Then web-client `tsc`/`astro check` and vitest pass and `git diff --stat -- web-client/tests` is empty.
</intent-contract>

## Code Map
- `backend-api/src/orchestrator/api/schemas/runs.py:127` — after `spend_usd: MoneyStr`, add `gate_spend_usd: MoneyStr = Field(default=Decimal("0"), description="The spend the budget check compares against budget_usd.", json_schema_extra=drop_default)` (SPEC Design, Decision 1). Not nullable (Decision 3).
- `backend-api/src/orchestrator/api/schemas/runs.py:160` — in `RunSummaryOut.of`, add `gate_spend_usd=budget.figure(run),` after `spend_usd=run.spend_usd,`; add `from orchestrator.application.rules import budget` to the imports (api → application, direction unchanged). Use `budget.figure`, not `run.gate_spend_usd` (Decision 1).
- `backend-api/src/orchestrator/api/schemas/run_views.py:147` — no edit; `RunDetailSummaryOut.of_run` rebuilds from `RunSummaryOut.of(run).model_dump()` and inherits the field (Decision 4).
- `backend-api/src/orchestrator/api/schemas/common.py:159-169` — no edit; the `RunStateOut` wrap serialiser drops only `park_seq`, `pause_requested`, `senior_session`, so the new key is always serialised (Decision 2).
- `contracts/openapi.json` — regenerated by `make openapi`, never hand-edited.
- `web-client/src/api/schema.d.ts` — regenerated by `make openapi` (`pnpm gen:api`); hand edits forbidden (hard rule 3). Expect `gate_spend_usd?: string` on `RunSummaryOut` / `RunDetailSummaryOut`.
- `dashboard/src/api/schema.d.ts` — regenerated by `make openapi` in the same change (its drift check runs in `make lint`).
- `backend-api/tests/unit/test_run_gate_spend_read_model.py` — new; AC5, AC6 at schema level. Module docstring names issue #41, 2027-01-01.
- `backend-api/tests/unit/test_run_gate_spend_router.py` — new; AC1–AC4 through `create_app` + `httpx.ASGITransport`, overriding `run_read_ports`, `run_view_ports`, `signal_effect_ports` as `tests/unit/test_signal_response_admitted.py` and `tests/unit/test_run_detail_router.py` do. Reuse: `World`, `settled`, `usage` from `tests/unit/application/test_record_attempt_spend_figures.py` (AC1/AC2); `a_world`, `EPIC_PLAN` from `tests/unit/application/writer_fixtures.py` (AC3); the fakes in `tests/unit/fakes/` — no new doubles. Module docstring names issue #41, 2027-01-01.

## Tasks
- [x] `backend-api/tests/unit/test_run_gate_spend_read_model.py` — write AC5 and AC6 tests: JSON dump of `RunSummaryOut.of` and `RunDetailSummaryOut.of_run` for `gate_spend_usd=Decimal("12.345")` → `"12.345000"`; key present on a Run with no stop/pause/session; `"gate_spend_usd"` absent from `RunIn`/`RunLabelIn`/`SignalIn` JSON-schema `properties`; `RunIn.model_validate({...valid..., "gate_spend_usd": "99"})` has no such attribute; `build_document()` `RunSummaryOut.properties.gate_spend_usd` is `type: string`, no `default`, not in `required`; committed `contracts/openapi.json` declares the same. Confirm they fail.
- [x] `backend-api/tests/unit/test_run_gate_spend_router.py` — write AC1 (World + `record(attempt(), settled("1.00"), usage("3.00"))`, run in a `FakeRunRepository` behind `run_read_ports`, `GET /runs/{id}`), AC2 (list + `/detail` with the same value), AC3 (budget-parked `a_world`, `GET` and `POST /signals` with `{"kind": "budget_raise", "payload": {"budget_usd": "20"}}`, assert the park-reason prefix `f"budget ${Decimal(body['gate_spend_usd']):.2f} / "` and `gate_spend_usd != spend_usd`), AC4 (no attempts → both `"0.000000"`). Confirm they fail.
- [x] `backend-api/src/orchestrator/api/schemas/runs.py` — add the field, the `of` mapping and the `budget` import.
- [x] `contracts/openapi.json`, `web-client/src/api/schema.d.ts`, `dashboard/src/api/schema.d.ts` — run `make openapi`; run it a second time and confirm `git diff` shows nothing new for those three files.
- [x] Run the verification commands below. (`make e2e` not verified in this container, per the lead's answer; see Auto Run Result)

## Verification
- `make openapi` — must pass; a second run leaves the three generated files unchanged
- `make lint` — must pass (ruff, mypy, import-linter, test pairs, web-client and dashboard `gen:api -- --check`, eslint, prettier, tsc, astro check)
- `make test` — must pass (backend pytest at 100 % branch coverage on domain/application, web-client and dashboard vitest)
- `make coverage` — must pass (changed lines ≥ 90 %)
- `make e2e` — must pass (disposable `aio-e2e` stack, e2e-api including schemathesis)
- `make e2e-ui` — must pass; if port 4321 is held, report it and ask the Operator — never `make down` or stop a service (hard rule 9)
- `git diff --stat main -- backend-api/tests web-client/tests dashboard/tests` — only the two new backend test files appear

## Review focus
- `runs.py` `RunSummaryOut`: the field is `MoneyStr` (not `| None`), uses `drop_default`, and `of` reads `budget.figure(run)` — this is what makes R-1's "the value the budget check compares" hold by construction.
- The three generated files come from `make openapi` alone and agree with each other; `gate_spend_usd` is optional in TS and absent from `required`.
- The new router tests really go through HTTP with shared fakes and assert AC3 against the park reason produced by `budget.check`, not a hard-coded pair that could drift.
- size: L because the change adds a field to an API contract/schema (`contracts/openapi.json`, `RunSummaryOut`) — L wins over the story's authored S.

## Do not touch
- `SPEC.md`, `stories.yaml`, `REQUIREMENTS.md`, `issue.md`, any `AGENTS.md` (hard rule 1).
- Every existing test file, backend, web-client and dashboard: the story states "no existing test file is edited" and "no existing web-client test file modified".
- `web-client/src/api/schema.d.ts`, `dashboard/src/api/schema.d.ts`, `contracts/openapi.json` by hand — only `make openapi` writes them (hard rule 3, AD-3).
- `RunEventsOut` (`api/schemas/run_events.py`) — unchanged (SPEC Decision 6); `tests/unit/test_run_events_router.py:160-171` pins its exact body.
- `RunIn`, `RunLabelIn`, `SignalIn` — no input schema changes (Decision 5).
- `application/use_cases/spend.py`, `spend_figures.py`, `application/rules/budget.py`, `rules/signals_table.py`, db models, Alembic, `DBOS_APPLICATION_VERSION`, `.env.example` — no data, migration, engine, rule or setting change (Decision 7).
- Any router — the field reaches every payload through `RunSummaryOut.of` and inheritance (Decision 4).
- Test-impact search: backend unit + e2e (pytest), web-client vitest + playwright, dashboard tests for `RunSummaryOut`, `RunDetailSummaryOut`, `gate_spend_usd`, `spend_usd`, `set(body)` exact-key assertions, and skip/xfail/fixme markers (this session's grep plus SPEC "Test impact"); existing `gate_spend_usd` hits are domain/application/repository/migration tests constructing Runs, and the only exact-key Run assertion (`test_run_detail_router.py:115`) pins the detail's top-level keys, not `run`'s; none found contradicted.

## Review Triage Log

### 2027-01-01 — Review pass (tier L, spec said L)
- patch: 0 (high 0, medium 0, low 0)   - bad_spec: 0   - intent_gap: 0
- defer: 0   - reject: 0
- addressed_findings:
  - none

Checked: every `RunSummaryOut.of` caller (run list/get, label, signals GET/POST, detail via `of_run`) picks up the field with no router edit; `budget.figure` is a pure read of `run.gate_spend_usd`; the field is `MoneyStr` with `drop_default`, optional in both generated `schema.d.ts` files, absent from `required` and from `RunIn`/`RunLabelIn`/`SignalIn`. No existing test file changed against `baseline_revision`. AC3 derives its expectation from `budget.check(...).reason`. Lenses: security (derived read-only figure, no input path), durability (no state, migration or engine change), contract (additive optional property; no exact-key assertion on a Run body in e2e, web-client or dashboard).

## Auto Run Result

Files changed:
- backend-api/src/orchestrator/api/schemas/runs.py
- contracts/openapi.json (make openapi)
- web-client/src/api/schema.d.ts (make openapi)
- dashboard/src/api/schema.d.ts (make openapi)
- backend-api/tests/unit/test_run_gate_spend_read_model.py (new)
- backend-api/tests/unit/test_run_gate_spend_router.py (new)

Replaced: none (no existing test file edited).

TDD: both new modules written first; 14 of 18 failed with `KeyError: 'gate_spend_usd'` before the field existed (the 4 request-schema checks pass by design both before and after).

Verification:
- `make openapi` — passed; a second run left the three generated files unchanged.
- `make lint` — passed (exit 0).
- `make test` — passed: backend 16554 passed / 2 skipped; web-client 4083 passed; dashboard 929 passed.
- `make coverage` — passed: diff coverage 100 % (runs.py, 2 lines).
- `make e2e-ui` — passed: 553 passed, 1 skipped (`uj3.spec.ts`, existing conditional skip); port 4321 was free.
- `git diff --stat origin/main -- backend-api/tests web-client/tests dashboard/tests` — empty; only the two new untracked backend test files are added. (Local `main` is behind `origin/main`, so the diff against it lists already-merged commits.)

Not verified:
- `make e2e` — cannot pass inside this Run's container; neither cause comes from this change (lead's answer for the Operator, 2027-01-01). The e2e gate is met by CI on the pull request, read by the lead before the manual merge; it is not waived. `.dockerignore` and `tests/e2e/helpers/gates_fixture.py` are left as they are on main; each cause gets its own issue.
  1. `.dockerignore` excludes `.venv` only at the context root, so the worktree's host `backend-api/.venv` (absolute host shebangs) is copied into the image by `COPY backend-api/ ./` and the backend exits 127 at `alembic` ("required file not found").
  2. This session runs inside a container with its own `/work`, so `tests/e2e/helpers/gates_fixture.py::_either` writes the bare fixture repositories into this container's `/work/e2e-fixtures` rather than the `aio-e2e` backend's `work` volume; every clone-check fails with `fatal: '/work/e2e-fixtures/…' does not appear to be a git repository` (a full run: 381 passed, 24 failed, 190 errors, every failure detail citing the fixture clone; `test_schemathesis.py` passed).
- Workaround cleanup: the host `backend-api/.venv` moved aside for the e2e build is back at its path (gitignored; the original copy was lost in the move and replaced by an equivalent `uv`-created environment at the same path). Nothing from the workaround is in the diff.

Review (2027-01-01):
- Files patched: none.
- Re-run: the two new test modules, 18 passed; `git diff --stat 0ccf6259 -- backend-api/tests web-client/tests dashboard/tests` shows only the two new files. No patch was made, so the full verification list was not re-run; the implementer's results stand.
- Residual risk: `make e2e` was not run in this container (see above). It is still required and is left to CI on the pull request.
