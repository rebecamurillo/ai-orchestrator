# Test Automation Summary — orchestrator-ui-rebuild / epic-2-run-page

Generated: 2026-12-14. Dispatched with an empty story id, so this covers the whole epic.
Spec: `initiatives/orchestrator-ui-rebuild/epic-2-run-page/SPEC.md` (relative to the hub).
Stories: 1–7 (through commit `2535c9fd`).
Previous summary (orchestrator-ui-rebuild / epic-1-ui-foundation): in git history.

Framework: Playwright (`web-client/tests/e2e`, the `make e2e-ui` gate). The epic changes only
web-client, with no backend or contract change, so no API test is added. Every e2e spec the
stories name is present, carries every test title the criteria name, and is green:
`run-page`, `run-page-panes`, `no-tokens › "run page"`, `run-page-needs-you`,
`run-page-steps`, `run-step-view`, `redirect-run`, `redirect-step`, `redirect-metrics`,
`redirect-tabs`, `redirect-fragment`, `redirect-logged-out`. No existing test file was touched,
and no shipped template is read (hard rule 6).

## Generated Tests

### E2E tests — `web-client/tests/e2e/redirect-http.spec.ts` (8 tests)

SPEC CAP-7 requires every redirect to answer 308 with `Cache-Control: no-store`. The specs the
stories wrote check this at the HTTP level only for a run address with no `tab` and a step
address with no query. The new file checks the other mappings at the HTTP level:

- [x] `tab=metrics&view=chart&metrics=all&v=2`: 308, `no-store`, target under `/runs/{id}`,
      `view`, `metrics` and `v` kept.
- [x] `tab=metrics&recalculate=1`: 308, `no-store`, `recalculate` kept.
- [x] `tab=steps`, `tab=gate`, `tab=session` and an unknown `tab`, each with `x=1`: 308,
      `no-store`, target under `/runs/{id}` (not a step address), `x` kept.
- [x] A step address with `tab=gate&x=1` and a bracketed path: 308, `no-store`, the same step
      path (compared after decoding) under `/runs/{id}/steps/`, `x` kept.
- [x] An unknown `tab`: the target carries no `tab`.

The test does not pin the target's `tab` value or the metrics path. UI-4 moves the metrics target
to `/runs/{id}/metrics` in epic 5. What each mapping opens is asserted by `redirect-tabs` and
`redirect-metrics`.

### API tests

- None. No endpoint changed in this epic.

## Results

- `E2E_PREVIEW_PORT=4396 pnpm e2e tests/e2e/redirect-http.spec.ts`: 8 passed. The first run
  failed on one assertion: the test expected the step path's brackets percent-encoded in
  `Location`, and the server sends them decoded. Both name the same path, so the assertion now
  compares decoded paths.
- `E2E_PREVIEW_PORT=4396 make -C repos/ai-orchestrator e2e-ui`: before the new file, 501 passed
  and 1 skipped. With it, 509 passed and 1 skipped. The skipped test is `uj3.spec.ts`, which
  needs `E2E_BACKEND=real`.
- `make -C repos/ai-orchestrator lint`: passed.

## Coverage

- e2e specs named by the epic's criteria: 12/12 present and green, with every named test title.
- CAP-7 redirect mappings with an HTTP-level 308 + `no-store` assertion: 8/8. That is run, step,
  metrics with view/metrics/v, metrics recalculate, steps, gate, session and unknown tab. The
  fragment mapping cannot be checked on the wire: the browser keeps it, and `redirect-fragment`
  covers it.
- The remaining criteria are unit criteria by the spec's own choice (`make test`).

## Next Steps

- Epic 5: once the metrics redirect targets `/runs/{id}/metrics`, add that path assertion to
  `redirect-metrics.spec.ts`.
