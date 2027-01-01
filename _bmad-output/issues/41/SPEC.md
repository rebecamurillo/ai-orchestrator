---
title: Run reads carry gate_spend_usd, the figure the budget check compares
capabilities:
  - R-1
  - R-2
  - R-3
  - R-4
  - R-5
status: final
companions:
  - REQUIREMENTS.md
---

# Issue #41: `gate_spend_usd` on the Run summary

## Context

Two spend figures live on a Run, and only one reaches any API payload.

- `Run.spend_usd` and `Run.gate_spend_usd` are both domain fields:
  `backend-api/src/orchestrator/domain/entities/run.py:66` (`spend_usd: Decimal = Decimal("0")`)
  and `:71` (`gate_spend_usd: Decimal = Decimal("0")`). Both are stored:
  `backend-api/src/orchestrator/infrastructure/db/models/run.py:127` (`MONEY`,
  `server_default=text("0")`). The repository reads a null as zero:
  `infrastructure/db/repositories/runs.py:79`. It writes the column at `:153`.
- `spend_usd` is the sum of each attempt's `cost_usd`, recomputed in
  `application/use_cases/spend.py::record_attempt_spend` (`spend.py:105`, the sum is
  `_run_spend_and_provisional`, `spend.py:188`).
- `gate_spend_usd` is the sum, per attempt, of the higher of the settled gateway figure and
  the harness money figure: `application/use_cases/spend_figures.py:104` (`figures_of`),
  `gate_usd=gate` at `:140`. It is written into the Run by `spend.py::_figure_columns`
  (`spend.py:136-144`, `"gate_spend_usd": spent.gate_usd` at `:141`). That happens from
  `record_attempt_spend` and from `reread_gateway_for_run` (`spend.py:115-132`). The re-read
  leaves `spend_usd` unchanged. A new Run starts at `gate_spend_usd=Decimal("0")`
  (`application/use_cases/create_run.py:257`).
- The budget check reads only the gate figure: `application/rules/budget.py:26-28`
  (`def figure(run) -> Decimal: return run.gate_spend_usd`), used by `check`, `exhausted`
  and `forced` in the same module. `budget_raise` is validated against it in
  `application/rules/signals_table.py:145` (`budget > figure(run)`).
- The Run read model is `RunSummaryOut(RunStateOut)` at
  `backend-api/src/orchestrator/api/schemas/runs.py:115`. It declares `spend_usd: MoneyStr`
  at `:127` and fills it with `spend_usd=run.spend_usd` at `:160` in `RunSummaryOut.of`
  (`:138`). No field carries `gate_spend_usd`.
- `MoneyStr` is `Annotated[Decimal, AfterValidator(_as_money), PlainSerializer(_money_string,
  return_type=str)]` (`api/schemas/common.py:111-115`). `_money_string` renders six
  decimals: `f"{value:.6f}"` (`common.py:74-76`). So zero is `"0.000000"` and one dollar is
  `"1.000000"`.
- `drop_default` (`api/schemas/common.py:124-127`) removes a defaulted field's JSON-schema
  `default`, so `openapi-typescript` emits the field as optional. `park_seq`,
  `pause_requested` and `senior_session` use it (`common.py:136`, `:155`, `:157`), as do
  `label` and `label_set_by_operator` on `RunSummaryOut` itself (`runs.py:134-135`). Today
  `contracts/openapi.json` lists `RunSummaryOut.required` as `id, status, template,
  version, project, repository, branch, budget_usd, spend_usd, plan_ref, created_at,
  admitted_signals`. `spend_usd` is `{"title": "Spend Usd", "type": "string"}`.
- Payloads built from `RunSummaryOut.of`:
  - `GET /api/v1/runs` items: `api/routers/run.py:131`
  - `GET /api/v1/runs/{run_id}`: `run.py:152`
  - `POST` and `GET /api/v1/runs/{run_id}/signals`: `api/routers/signals.py:79`
    (`_summary_of`), returned at `:102` and `:113`
  - `PATCH /api/v1/runs/{run_id}`: `api/routers/run_label.py:56`
  - `CreateRunOut.run` (`runs.py:184`), returned by `POST /runs`,
    `POST /repositories/{id}/init` (`api/routers/repository_init.py:86`) and
    `POST /harnesses/{name}/readiness` (`api/routers/harness_readiness.py:99`)
  - `QueueItemOut.run`: `api/schemas/queue.py:50`
  - the detail's `run` field: `RunDetailSummaryOut(RunSummaryOut)` at
    `api/schemas/run_views.py:106`, built in `of_run` from
    `RunSummaryOut.of(run).model_dump()` (`run_views.py:147`), used by `RunDetailOut` at
    `:343`
- MCP tools are each one REST call (`infrastructure/mcp/facade.py`, module docstring). A tool
  that returns a Run returns whatever the REST route answers.
- `RunEventsOut` (`api/schemas/run_events.py:29`, filled at `:42`) also carries
  `spend_usd`. It is the long-poll change notice of `GET /runs/{id}/events`, not a
  `RunSummaryOut`.
- Two generated TypeScript files are built from the contract in full:
  `web-client/src/api/schema.d.ts` (`RunSummaryOut` around line 4800: `spend_usd: string;`,
  `park_seq?: number;`) and `dashboard/src/api/schema.d.ts`, which also holds
  `RunSummaryOut`. `make openapi` regenerates both (`Makefile:176-179`). `make lint` runs
  `gen:api -- --check` for both (`Makefile:53`, `:55`).

## Rules that bind this change

From `AGENTS.md` (root):

- Hard rule 1: "Existing test files are protected, not immutable. Adding new test files is always free." It also says: "An existing test may be updated, extended, or have assertions removed or replaced **only when a declared behaviour change requires it**". And: "No exception, ever: deleting, skipping, or relaxing a failing test with no declared behaviour change behind it; weakening what is asserted without an equal or stronger replacement; touching tests unrelated to the story being executed."
- Hard rule 2 (AD-2): "in backend-api, `domain` ← `application` ← {`api`, `infrastructure`} ← `main.py`. `domain/` and `application/` never import `fastapi`, `sqlalchemy`, `dbos`, `subprocess`, `os`, `shutil`, `httpx`, `langfuse`, `git`"
- Hard rule 3 (AD-3): "**The contract is generated, never hand-written** (AD-3): API payload types in web-client come only from `pnpm gen:api`. Editing `src/api/schema.d.ts` by hand is forbidden."
- Hard rule 4 (AD-8): "**Status has two writers** (AD-8): `apply_step_result` for execution transitions (called by the walker inside the engine step) and `signal_run` for operator transitions. Executors, routers, adapters, and islands never write or derive a status."
- Hard rule 6 (AD-18): "**TDD** (AD-18): a story's tests exist and fail before its implementation exists; a story is done only when every gate that has landed passes. `make lint` and `make test` always apply; `make e2e-api` and `make e2e-ui` apply from the story that lands them (1.2 and 1.3)." It continues: "Unit tests use the shared fakes in `tests/unit/fakes/`; do not create new doubles for a port that already has one. **No test, unit or e2e, may pin shipped template content**"
- Hard rule 9: "**Never stop the operator's running services without authorization**"
- Quality: "`orchestrator.domain` and `orchestrator.application` hold 100 % branch coverage (`make test` fails under it); [...] changed lines are 90 % covered (`make coverage`). Every source module has a test module naming it or `make lint` fails (test pairs)."
- Conventions: "Ids are UUIDv7; times are ISO 8601 UTC with `Z`; money is a decimal string in USD."
- Conventions: "**Comments earn their place** (Operator rule, 2026-09-30). A comment says what the code cannot"
- Data capture: "No status, route, retry or park reads them, except the budget gate, which reads the two cost figures." and "Do not add other data-collection paths".

From `backend-api/AGENTS.md`:

- "Decision rule: **business rule → `application/`; talks to the outside world → `infrastructure/`; HTTP shape → `api/`; a concept every layer names → `domain/`.**"
- "**Routers** are thin: parse → call one use case → map result/`ProblemDetail`."
- "**Migrations**: every model change ships with an Alembic revision". This change makes no model change, so it adds no revision.
- "A module is ≤ 400 lines; a function ≤ 50 lines (ruff `PLR0915`, `C901` ≤ 10)."

From `web-client/AGENTS.md`:

- "**Types come from the contract** (AD-3). `pnpm gen:api` regenerates `src/api/schema.d.ts` from `../contracts/openapi.json`; `pnpm gen:api --check` runs in `make lint`."

From `_bmad-output/architecture/ARCHITECTURE-SPINE.md`:

- AD-3: "Pydantic schemas in `api/schemas/` are the single source. `make openapi` exports `contracts/openapi.json`; web-client generates `src/api/schema.d.ts` with `openapi-typescript` and calls through `openapi-fetch`. CI regenerates both files and fails on `git diff --exit-code`; no TypeScript type for an API payload is written by hand."
- AD-18: "Backend unit tests use only in-memory implementations of the ports, one fake per port in `tests/unit/fakes/`, and drive use cases directly. `tests/e2e/` hits a running compose stack over HTTP (httpx scenarios + Schemathesis from `/openapi.json`)." and "Checkable gates: every `src` module has a test module; [...] changed lines ≥ 90 % covered; CI order lint → unit → e2e-api → e2e-ui."
- Conventions table, "Dates & money": "Money `numeric(12,6)` USD, JSON as string".
- Conventions table, "Read models": "Every screen reads one endpoint shaped for it [...]; the UI performs no joins or aggregation across endpoints."

An existing disagreement this change does not depend on: AD-11 says "when set, `spend_usd > budget_usd` parks the Run". The code compares `gate_spend_usd` (`rules/budget.py:26-28`, the "RM-4" comments in `run.py:69` and `budget.py:4`, a decision that exists only in code). REQUIREMENTS leaves the budget rule unchanged and out of scope. This change exposes whatever `rules/budget.figure(run)` returns. It neither resolves nor deepens the disagreement. The spine amendment is the Operator's to make, separately.

## Design

### Decisions

1. **One field on `RunSummaryOut`.** Add it in `backend-api/src/orchestrator/api/schemas/runs.py`, right after `spend_usd` (`:127`):

   ```python
   gate_spend_usd: MoneyStr = Field(
       default=Decimal("0"),
       description="The spend the budget check compares against budget_usd.",
       json_schema_extra=drop_default,
   )
   ```

   In `RunSummaryOut.of`, add `gate_spend_usd=budget.figure(run),` after `spend_usd=run.spend_usd,` (`:160`). Import `from orchestrator.application.rules import budget`. The module already imports from `orchestrator.application.rules.signals`, so the layer direction is unchanged (api → application). The value goes through `budget.figure` rather than `run.gate_spend_usd` so that R-1's "the same value the budget check compares" holds by construction, whatever `figure` reads.
2. **Always serialised, optional in the generated type.** `RunStateOut`'s wrap serialiser removes only `park_seq`, `pause_requested` and `senior_session` (`common.py:159-169`), so `gate_spend_usd` is in every response body. The default plus `drop_default` keeps it out of the schema's `required` list and gives it no `default`. `openapi-typescript` then emits `gate_spend_usd?: string`. Existing web-client fixtures that build a Run without the field keep compiling, with no edits to protected test files (REQUIREMENTS, "Decisions taken without the author"). The property stays a string type (`PlainSerializer(return_type=str)`), like `spend_usd`.
3. **Not nullable.** The stored column and the entity default to zero and are never null (`runs.py:79`). The type is `MoneyStr`, not `MoneyStr | None`.
4. **Inheritance carries the field everywhere else.** `RunDetailSummaryOut.of_run` rebuilds from `RunSummaryOut.of(run).model_dump()` (`run_views.py:147`), so the detail's `run` field gains it with no edit. The list, single read, signal POST/GET, label PATCH, `CreateRunOut.run`, `QueueItemOut.run` and MCP tool answers gain it too, with no edit to any router.
5. **No input schema changes.** `RunIn` (`runs.py:64`), `RunLabelIn` (`:109`) and `SignalIn` (`api/schemas/signals.py:22`, whose `payload` dict carries a budget raise's `budget_usd`) are untouched. Pydantic's default `extra="ignore"` means a client that sends `gate_spend_usd` in a body has it ignored, not stored.
6. **`RunEventsOut` is not changed.** R-1 lists the reads it covers: list items, single read, signal responses and detail `run`. The REQUIREMENTS decision places the field on `RunSummaryOut` and every payload built from it. `RunEventsOut` is the long-poll change notice, a separate model. Changing it would revise the exact-body assertion in `tests/unit/test_run_events_router.py:160-171` with no requirement behind it. It stays as it is.
7. **No data, migration, engine or rule change.** No Alembic revision, no `DBOS_APPLICATION_VERSION` bump, no change to `spend.py`, `spend_figures.py`, `rules/budget.py`, `rules/signals_table.py` or the alert text. No setting, so `.env.example` is untouched (hard rule 8 does not apply).
8. **Money format.** The "existing money format" in AC-1 and AC-4 is `MoneyStr`'s six decimals. So `spend_usd` reads `"1.000000"` where AC-1 writes `"1.00"`, and zero reads `"0.000000"` for both fields.
9. **Generated files.** `make openapi` rewrites `contracts/openapi.json`, `web-client/src/api/schema.d.ts` and `dashboard/src/api/schema.d.ts`. The dashboard file is generated from the whole contract, and its drift check runs in `make lint`, so it is regenerated in the same change. This is not a Garden behaviour change: no dashboard source reads `RunSummaryOut`.

### Files

Edit:
- `backend-api/src/orchestrator/api/schemas/runs.py`: the field, the `of` mapping and the `budget` import. No comment is needed beyond the field's schema `description`.
- `contracts/openapi.json`: regenerated by `make openapi`, never hand-edited.
- `web-client/src/api/schema.d.ts`: regenerated by `make openapi` (`pnpm gen:api`).
- `dashboard/src/api/schema.d.ts`: regenerated by `make openapi`.

Create:
- `backend-api/tests/unit/test_run_gate_spend_read_model.py`: schema-level unit tests (AC-5, AC-6).
- `backend-api/tests/unit/test_run_gate_spend_router.py`: API tests over httpx ASGI with the shared fakes (AC-1 to AC-4).

No file is deleted. No existing test file is edited.

### Domain rules as testable statements

- D-1: For every Run `r`, `RunSummaryOut.of(r).model_dump(mode="json")["gate_spend_usd"] == f"{budget.figure(r):.6f}"`.
- D-2: `RunSummaryOut.of(r)`'s `spend_usd` is unchanged by this change. It is still `f"{r.spend_usd:.6f}"`.
- D-3: When an attempt's settled gateway cost is `1.00` and its harness money figure is `3.00`, the stored Run after `record_attempt_spend` reads `spend_usd == "1.000000"` and `gate_spend_usd == "3.000000"` on every Run read.
- D-4: A Run with no attempts reads `spend_usd == gate_spend_usd == "0.000000"`.
- D-5: `gate_spend_usd` is present in every serialised `RunSummaryOut` and `RunDetailSummaryOut`, at every status, with no stop, no pause and no session.
- D-6: `"gate_spend_usd"` is absent from the JSON schema `properties` of `RunIn`, `RunLabelIn` and `SignalIn`.
- D-7: In the exported OpenAPI document, `components.schemas.RunSummaryOut.properties.gate_spend_usd.type == "string"`. The property has no `default`, and `gate_spend_usd` is not in `RunSummaryOut.required`.
- D-8: On a Run parked on budget, the response of `GET /runs/{id}/signals` carries `gate_spend_usd` whose value, to two decimals, is the first figure in `budget.check(run).reason` (`"budget $X / $Y"`).

## Test impact

**Altered value: `RunSummaryOut` (class at `api/schemas/runs.py:115`, `of` at `:138`).** The change adds one response property. Old: the body has no `gate_spend_usd`. New: the body has `gate_spend_usd` = `budget.figure(run)` as a `MoneyStr` string. No existing key changes value or presence.

Callers, each gaining the property in its response with no code edit:
- `api/routers/run.py:131` (`GET /runs` list) and `:152` (`GET /runs/{id}`)
- `api/routers/signals.py:79` (`_summary_of`, behind `POST /runs/{id}/signals` at `:102` and `GET /runs/{id}/signals` at `:113`)
- `api/routers/run_label.py:56` (`PATCH /runs/{id}`)
- `api/schemas/runs.py:184` (`CreateRunOut.of`, behind `POST /runs` at `run.py:113`, `repository_init.py:86` and `harness_readiness.py:99`)
- `api/schemas/queue.py:50` (`QueueItemOut.of`, behind `GET /queue`, `api/routers/queue.py:26`)
- `api/schemas/run_views.py:147` (`RunDetailSummaryOut.of_run`, behind `GET /runs/{id}/detail`, `RunDetailOut` at `:343`)
- The MCP tools that proxy these routes (`infrastructure/mcp/tools.py`, `initiative_tools.py`): they pass the REST body through.

Existing tests that touch the altered model, with the result under the new behaviour. None pins the absence of the key or the exact key set of a Run summary, so none needs revising:

*Backend unit lane (`backend-api/tests/unit`, `make test`):*
- `tests/unit/test_runs_schemas.py:103-113` (`test_run_summary_out_renders_the_minimal_fields`) asserts individual attributes. Still passes.
- `tests/unit/test_runs_schemas.py:116-120` (`test_run_summary_out_renders_money_as_a_decimal_string`) asserts `budget_usd` and `spend_usd` keys. Still passes. AC-5's new test carries the gate-spend equivalent.
- `tests/unit/test_runs_schemas.py:132-139` (`test_create_run_out_of_a_result`) still passes.
- `tests/unit/test_stop_identity_schemas.py:29,34,38` asserts `park_seq` absent from `required` and from the dump. Still passes. The new field does not touch `park_seq`.
- `tests/unit/test_pause_schemas.py:24,28,43,50` does the same for `pause_requested`. Still passes.
- `tests/unit/test_run_senior_session_read_model.py:16,20,34,35` does the same for `senior_session`. Still passes.
- `tests/unit/test_run_detail_router.py:115-125` pins the detail's *top-level* keys (nine sections), not `run`'s keys. Still passes.
- `tests/unit/test_board_initiative_fields_router.py:22-32` (`NINE_KEYS`) pins the same top-level detail keys. Still passes.
- `tests/unit/test_signal_response_admitted.py:49,94,125` asserts `admitted_signals` only. Still passes. Its fixture at `:100-111` is the model for AC-3.
- `tests/unit/test_run_label_router.py`, `tests/unit/test_run_label_preserved.py`, `tests/unit/test_skip_epic_signal_router.py:112`, `tests/unit/test_session_router.py:115-153`, `tests/unit/test_terminal_signal_router.py:226-246`, `tests/unit/test_standing_rules_router.py:59` and `tests/unit/test_mcp_endpoint.py:108-121` read named keys of Run bodies. All still pass.
- `tests/unit/application/test_signals_table.py:66` names the function `admitted_signals`, not a payload key. Unaffected.
- `tests/unit/test_export_openapi.py` asserts document shape, determinism and named schemas. Still passes.
- The budget-rule and spend tests (`tests/unit/application/test_budget_figure.py`, `test_budget_figure_readers.py`, `test_budget_rule*.py`, `test_budget_raise_*.py`, `test_record_attempt_spend*.py`, `test_spend_reread.py`) exercise code this change does not touch. Unaffected.
- `tests/unit/test_run_events_router.py:160-171` pins the exact `RunEventsOut` body including `spend_usd`. Unaffected, because `RunEventsOut` does not change (Decision 6).
- `tests/unit/test_notify_webhook.py:45,67` covers the webhook payload's `spend_usd`, not a `RunSummaryOut`. Unaffected.

*Backend e2e lane (`backend-api/tests/e2e`, `make e2e` / `make e2e-api`):*
- `tests/e2e/test_schemathesis.py` validates responses against `/openapi.json`. The new property is declared as a string and always sent as one. It passes unchanged and now also checks the new property's type.
- `tests/e2e/test_budget_raise.py:280`, `tests/e2e/test_budget_spent_dispatches_nothing.py:145`, `tests/e2e/test_hub_run.py:302`, `tests/e2e/test_uj3.py:283,407,532` and `tests/e2e/test_initiative_advance.py:674,769-770` read named keys (`admitted_signals`). Still pass.
- `tests/e2e/test_run_facts_schema.py:35-42` checks the `run.gate_spend_usd` database column. It is unchanged and still passes.
- `tests/e2e/test_run_persistence.py:123,316,359` covers repository round-trips. Unaffected.

*Web-client unit lane (`web-client/tests/unit`, vitest, `make test`) and type check (`pnpm lint`, `make lint`):*
- Consumers of `components['schemas']['RunSummaryOut' | 'RunDetailSummaryOut']`: `src/islands/Board.tsx`, `src/lib/state-map.ts`, `src/lib/run/panel-tab.ts`, `src/lib/run/detail.ts`, `src/lib/diagram/run-tree.ts`, `src/lib/runs/queue.ts`. They gain an optional property they do not read, so there is no type error.
- Fixtures typed on those schemas: `tests/unit/state-map.test.ts` and `tests/fixtures/run-detail.ts`, plus about 40 files that build Run objects with `spend_usd`. They compile unchanged because the new property is optional (Decision 2).
- `tests/unit/gen-api.test.ts` drives the drift gate on scratch files. Unaffected.

*Web-client e2e lane (`web-client/tests/e2e`, playwright, `make e2e-ui`):*
- `tests/e2e/no-tokens.spec.ts` and `tests/e2e/redirect-fixture.ts` stub Run payloads without the field. No screen reads it, so they still pass.

*Dashboard (`dashboard/`, `make lint` / `make test`):* no source file references `RunSummaryOut` outside the generated `src/api/schema.d.ts`. Only the generated file changes.

No skipped, `fixme` or `xfail` test references `RunSummaryOut`, `spend_usd` or `gate_spend_usd` (searched: `pytest.mark.skip`, `xfail`, `test.fixme`, `test.skip(`, `it.skip(`, `describe.skip` in the lanes above; the three files the names `skip_step`/`skip` matched hold no such marker).

Search: backend unit, backend e2e, web-client vitest + tsc, web-client playwright, dashboard vitest + tsc, for `RunSummaryOut`, `RunDetailSummaryOut`, `RunSummaryOut.of`, `spend_usd`, `gate_spend_usd`, `set(body)`, `== {`, `required`, `skip`/`xfail`/`fixme`; 10 callers (7 of `RunSummaryOut.of`, 3 of `CreateRunOut.of`), 0 tests pinning the old behaviour (the existing tests listed above read the altered payloads; none needs a revision).

## Verification

Commands that must pass, run from the repository root. None stops a running service (hard rule 9). If `make e2e-ui` finds port 4321 held, ask the Operator; do not run `make down`.

- `make openapi`: regenerates `contracts/openapi.json`, `web-client/src/api/schema.d.ts` and `dashboard/src/api/schema.d.ts`. A second run leaves `git diff` empty for those three files.
- `make lint`: ruff, mypy, import-linter, test pairs, the `gen:api -- --check` drift gates for web-client and dashboard, eslint, prettier, tsc and astro check.
- `make test`: backend pytest with 100 % branch coverage on domain and application, web-client vitest and dashboard vitest.
- `make coverage`: changed lines at 90 % or more.
- `make e2e`: disposable `aio-e2e` stack, `e2e-api` including schemathesis.
- `make e2e-ui`: playwright against the built web-client.

Tests to add. Each fails before the field exists.

In `backend-api/tests/unit/test_run_gate_spend_router.py` (integration through `create_app` + `httpx.ASGITransport`, with fakes from `tests/unit/fakes/`; header docstring names issue #41, 2027-01-01):

- **AC-1.** Build the Run with the `World` helper of `tests/unit/application/test_record_attempt_spend_figures.py`: `world.record(world.attempt(), settled("1.00"), usage("3.00"))`. Put the returned Run in a `FakeRunRepository` behind `run_read_ports`, then `GET /api/v1/runs/{id}`. Assert `body["spend_usd"] == "1.000000"`, `body["gate_spend_usd"] == f"{budget.figure(run):.6f}"` (that is `"3.000000"`), and that the two values differ.
- **AC-2.** The same Run. `GET /api/v1/runs` has the item with that id carrying the same `gate_spend_usd`. `GET /api/v1/runs/{id}/detail` (behind `run_view_ports`, with the fakes `tests/unit/test_run_detail_router.py::Api` uses) has `body["run"]["gate_spend_usd"]` equal to the same value.
- **AC-3.** A Run parked on budget, built with `a_world("needs_you", EPIC_PLAN, {BUILD: "done"}, park_kind="budget", park_path=BUILD, gate_spend_usd=Decimal("9"), spend_usd=Decimal("4"), budget_usd=Decimal("5"), park_reason=<budget.check(run).reason>)` (as `tests/unit/test_signal_response_admitted.py:100-111` does). `GET /api/v1/runs/{id}/signals` answers `gate_spend_usd` with `f"budget ${Decimal(body['gate_spend_usd']):.2f} / "` as the prefix of the park reason, and `gate_spend_usd != spend_usd`. A second case: `POST /api/v1/runs/{id}/signals` with `{"kind": "budget_raise", "payload": {"budget_usd": "20"}}` over the same world (with `signal_effect_ports` overridden as in that file) answers the same `gate_spend_usd`.
- **AC-4.** A Run built like `tests/unit/test_run_detail_router.py::a_run()`, with no attempts and default spend. `GET /api/v1/runs/{id}` answers `body["spend_usd"] == body["gate_spend_usd"] == "0.000000"`.

In `backend-api/tests/unit/test_run_gate_spend_read_model.py` (unit; header docstring names issue #41, 2027-01-01):

- **AC-5.**
  - `RunSummaryOut.of(run_with(gate_spend_usd=Decimal("12.345")))` dumped in JSON mode gives `"12.345000"`, equal to `common._money_string(Decimal("12.345"))`. Under that `MoneyStr` serialiser, `spend_usd` of the same Run gives `"0.000000"`.
  - `RunDetailSummaryOut.of_run(run, admitted_signals=())` carries the same value.
  - The key is present on a Run with no stop, pause or session (D-5).
  - For each of `RunIn`, `RunLabelIn` and `SignalIn`, `"gate_spend_usd" not in Model.model_json_schema().get("properties", {})`.
  - `RunIn.model_validate({..valid fields.., "gate_spend_usd": "99"})` yields a request with no `gate_spend_usd` attribute.
- **AC-6.**
  - `export_openapi.build_document()["components"]["schemas"]["RunSummaryOut"]` has `properties["gate_spend_usd"]["type"] == "string"`, no `"default"` key in that property, and `"gate_spend_usd"` not in `required`.
  - The committed `contracts/openapi.json` declares the same property.
  - The web-client and dashboard `gen:api -- --check` inside `make lint` passes: no drift in either `schema.d.ts`.

AC-7 (web-client type check and tests): covered by `make lint` (web-client `pnpm lint`: `tsc --noEmit` and `astro check`) and `make test` (web-client vitest), passing with `git diff --stat -- web-client/tests` empty. No web-client test is added: there is no display change, and the generated type is the whole web-client delta.
