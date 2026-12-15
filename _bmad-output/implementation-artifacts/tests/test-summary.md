# Test Automation Summary — orchestrator-ui-rebuild / epic-5-run-metrics-page

Generated: 2026-12-15. Dispatched with an empty story id, so this covers the whole epic.
Spec: `initiatives/orchestrator-ui-rebuild/epic-5-run-metrics-page/SPEC.md` (relative to the hub).
Stories: 1, 2, 3 (through commit `13ad36a9`).
Previous summary (orchestrator-ui-rebuild / epic-4-files): in git history.

Frameworks: Playwright (`web-client/tests/e2e`, the `make e2e-ui` gate) against the built
server and the stub backend. Reads are mocked by `page.route()`, the same pattern as
`run-metrics-page.spec.ts`.

Stories 2 and 3 had already landed browser tests for the e2e criteria they name:
`run-metrics-page.spec.ts` (390 px, "All n run metrics ›", every entry point),
`redirect-metrics.spec.ts` (308s, chart/all/v2, `recalculate=1`, an unknown `v`),
`run-page-panes.spec.ts` (no Metrics tab) and `no-tokens.spec.ts › "metrics page"`. The rest of
CAP-1 and CAP-2 was tested only in unit tests (jsdom). This run covers that in a real browser.
No existing test file was touched, and no shipped template is read. The catalogue and every
value are fixtures owned by the spec (hard rule 6). The run id is the one the stub backend
already knows (`0193a000-…00c4`), so the page's SSR existence read answers 200.

## Generated Tests

### E2E tests — `web-client/tests/e2e/run-metrics-page-flows.spec.ts` (12 tests)

First screen, ended run (CAP-1):
- [x] "To review in the change" with its sub-line lists signals 3, then 1, then 0. Each has
  "evidence ›": `#findings` for a SARIF-backed metric, `#metric-{id}` otherwise.
- [x] "What it cost" lists exactly the catalogue's headline entries (a `D`-level cost entry is
  left out). All four boxes are present.
- [x] Gateway 1.00 and harness 1.02 show "differs · why?", which opens the catalogue's method text.
- [x] Gateway 1.00 and harness 1.004 show no "differs".
- [x] A gateway that never reported reads "not recorded" on the cost figure, with no "differs".
- [x] ⋯ › Recalculate shows "runs the calculation again; writes result version 3; earlier
  versions stay". Keep posts nothing; confirming posts `/metrics/calculate` once.

A run that has not ended (CAP-1):
- [x] Running: the during-run sentence, "Measured when the run ends.", "values so far" in the
  header, and no Recalculate in ⋯.
- [x] Failed: "or with ⋯ › Recalculate" in both sentences.

One level down (CAP-2):
- [x] Two repositories give two columns plus all (4 header cells with "signal") and "per 100".
  A finding count links to `#findings-opengrep-repos-web` and to
  `/api/runs/{id}/analysis/{aid}/sarif/opengrep`. No `tier n` text appears.
- [x] The hint control opens the "how … is calculated" dialog. A value opens the origin drawer.
- [x] A value whose API word is "not run in v2" reads "not run in v2", never 0.
- [x] An analysis read that answers 500 shows "Code signals could not be read. The orchestrator
  answered 500 at …" while the other run metrics still render.

### API tests

None generated. The epic is web-client only (SPEC: no new read and no new calculation), and
every route it reads is covered by the existing `e2e-api` scenarios.

## Coverage (epic success criteria with a browser test)

- CAP-1: review order and evidence links, catalogue-driven boxes, harness "differs", "not
  recorded", Recalculate behind ⋯, during-run and failed sentences: all covered (new spec).
  Query parameters are covered by `redirect-metrics.spec.ts`.
- CAP-2: the change by question, findings links and SARIF, hint, origin drawer, missing words,
  a failed block read (new spec). 390 px and the anchor are covered by `run-metrics-page.spec.ts`.
  Breakdown tables and "How these were measured" content are covered by unit tests only.
- CAP-3: covered by the specs story 3 landed (entry points, 308s, panel tabs).

## Verification

- `run-metrics-page-flows.spec.ts --repeat-each=3`: 36 passed.
- `E2E_PREVIEW_PORT=4396 E2E_STUB_BACKEND_PORT=8796 make e2e-ui`: 548 passed, 1 skipped
  (`uj3.spec.ts`, which needs `E2E_BACKEND=real`). Bound off the default ports (hard rule 9).
- `pnpm lint` (eslint, prettier, tsc, astro check, test pairs): green.
