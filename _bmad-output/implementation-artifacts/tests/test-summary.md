# Test Automation Summary — orchestrator-ui-rebuild / epic-1-ui-foundation

Generated: 2026-12-13. Dispatched with an empty story id, so this covers the whole epic.
Spec: `initiatives/orchestrator-ui-rebuild/epic-1-ui-foundation/SPEC.md` (relative to the hub).
Stories: 1–5 (through commit `e792bc78`).
Previous summary (orchestrator-initiative-steps / epic-11-initiative-page): in git history.

Framework: Playwright (`web-client/tests/e2e`, the `make e2e-ui` gate). The epic changes only
web-client, with no backend or contract change, so no API test is added. Every e2e spec the
stories name is present and green: `theme.spec.ts` (3 AC5), `shell.spec.ts` (4 AC3–AC5),
`board.spec.ts` and `initiatives.spec.ts` (5 AC1, AC3). The new file covers flows that cross
stories and that those specs leave out. The two counts reads are mocked with `page.route()`.
No existing test file and no stub route was touched, and no shipped template is read (hard
rule 6).

## Generated Tests

### E2E tests — `web-client/tests/e2e/epic-1-ui-foundation.spec.ts` (6 tests)

- [x] Story 4 AC1 in the browser: board counts {3, 1, 2} and initiative counts {4, 1} show as
      rail counts 4 / "1 waiting on you" and 3 / "2 waiting on you", and the readout reads
      "3 running · 1 queued · 2 waiting on you · updated …" (on the Queue page).
- [x] Story 4 scope: the Initiatives waiting line goes to `/initiatives?filter=needs_you`, where
      the "Waiting on you" filter is selected.
- [x] Story 4 scope (error case): a 503 on the Runs read shows "Runs counts could not be read.
      The orchestrator answered 503 at HH:MM." The Initiatives count stays and the page still
      renders.
- [x] Story 4 AC2 in the browser (error case): one successful read, then aborted reads. After
      61 s on the page clock the age carries `data-stale` and the readout ends
      "— the instance is not answering".
- [x] Story 3 scope: Dark chosen in one tab applies to a second tab under System through the
      `storage` event, without a reload, and the radio there shows Dark checked.
- [x] Story 3 scope: Light chosen on `/runs` holds on `/metrics`, `/projects` and `/templates`.

### API tests

- None. No endpoint changed in this epic.

## Results

- `pnpm exec playwright test tests/e2e/epic-1-ui-foundation.spec.ts` → 6 passed.
- `E2E_PREVIEW_PORT=4396 E2E_STUB_BACKEND_PORT=8796 make e2e-ui` → 466 passed, 1 skipped
  (`uj3.spec.ts`, which was already skipped). Nothing red to fix.
- `pnpm lint` (eslint, prettier, tsc, astro check, test pairs) → passed.

## Coverage

- e2e specs named by the epic's criteria: 4/4 present and green (theme, shell, board,
  initiatives).
- Story criteria with an e2e assertion: story 3 AC5; story 4 AC1–AC5 (AC1 and AC2 now also
  checked in the browser); story 5 AC1 and AC3. The rest are unit criteria by the spec's own
  choice (stories 1 and 2, 3 AC1–AC4 and AC6, 5 AC2 and AC4–AC6).
- Shell behaviours in story 4's scope: counts, waiting links, failed-read sentence, stale
  readout, phone top bar and wording are all covered.

## Next Steps

- The Runs waiting line links to `/` without a filter. The Runs board has no "waiting"
  filter yet, so no test pins that address.
