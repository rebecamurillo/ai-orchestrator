# Test Automation Summary — orchestrator-garden-dashboard / garden-3-map

Generated: 2026-12-22. The story id was empty, so this covers the whole epic.
Spec: `initiatives/orchestrator-garden-dashboard/garden-3-map/SPEC.md` (relative to the hub).
Stories: 3.1–3.10 (through commit `2359b88d`).
Previous summary (garden-2-foundation): in git history.

Framework: Playwright (`@playwright/test` 1.62.1), Chromium with `--use-angle=swiftshader`,
against the built Garden server and the stub instances server (`dashboard/playwright.config.ts`,
ports 4391/4392 by default).

Already in place before this run: every acceptance criterion of epic 3 has its own vitest test
under `dashboard/tests/unit` (jsdom, canvas test double, G-8), and `tests/e2e/demo.spec.ts`
(story 3.10) walks the EXPERIENCE.md § 10 demo: register a/b/c, districts, the too-old sign,
the running and dashed-plot cards, W to the waiting card and its step address, b down and back.

## Generated Tests

### API Tests
- None. Epic 3 adds no HTTP route. Garden's routes are covered by `tests/e2e/api.spec.ts` (epic 2).

### E2E Tests
- [x] `dashboard/tests/e2e/map.spec.ts`, which covers the map features the demo walk does not reach:
  - **Empty map** (story 3.8). With no instance registered, the page shows "No instance registered", the explanation and "Add an instance" → `/instances`, and no map region.
  - **Header readout and health popover** (story 3.7). "2 running", the "1 waiting on you" button, "2 of 2 instances connected". The popover has one row per instance with its state word, version, `serves “…”` (served name differs from the registry name), "read N s ago" and the Instances link. Esc closes it. The waiting button pins the waiting card.
  - **Agents list and Esc order** (story 3.7). L opens "Agents on the map (3)" with the waiting row first. Enter on a row pins the card. The first Esc closes the card and puts focus back on its label; the second Esc closes the list.
  - **Scene with WebGL** (story 3.2). Zoom in, Zoom out and Fit all are present. One canvas, and no "cannot draw" notice. Labels survive zoom, Fit all and key 0. No instance token appears in the page (AD-1).
  - **Token-refused sign** (story 3.8). The registry fixture holds a sealed token the instance answers 401. Its sign has the title, the explanation and the "Instances › {name}" link. The cause line `GET …/api/v1/overview — 401` is hidden at Fit all and appears after zooming in. The island has no gardener, the other instance keeps its gardener, and the header shows a "token refused" chip.
  - **Day and night** (story 3.9). With dark mode emulated, the page background is the night `bg` (`#0E1722`). Switching to light gives the day `bg` (`#F4F1EA`) without a reload, and the labels are still drawn.

## Results
- `playwright test tests/e2e/map.spec.ts`: 6/6 passed. With `--repeat-each=3`: 18/18 passed.
- Whole Garden e2e suite (`playwright test`): 28/28 passed, so the new spec runs alongside the existing specs with no conflict.
- `prettier --check`, `eslint`, `tsc --noEmit`, `check-test-pairs`, `e2e-spec-lists.test.ts`: all passed.

## Coverage (browser level, epic 3 features)
- Map states: 5/7 covered (connected, empty, down, too old, token refused). Not covered: reading (the first read finishes faster than a test can catch it), and nothing running, which is covered by unit tests.
- Header, W, Agents list, Esc, health popover: 5/5.
- Hover card and Open in orchestrator: running, not recorded, waiting and the step link are covered by the demo spec. The "this step ended" card is covered by unit tests only.
- Day and night: the HTML layer follows the computer. Scene lights are not checked, because that would need pixel assertions, which G-8 rules out.
- The WebGL-missing notice is covered by unit tests only.

## Next Steps
- `make e2e-garden` and the CI job run only `tests/e2e/demo.spec.ts`
  (`backend-api/tests/unit/test_makefile_e2e_garden.py` pins that path). To run `map.spec.ts` in CI,
  the Operator would need to widen the recipe, for example to `playwright test` for the whole suite.
  This run did not change it.
