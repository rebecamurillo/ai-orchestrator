# Test Automation Summary — orchestrator-garden-dashboard / garden-2-foundation

Generated: 2026-12-22. The story id was empty, so this covers the whole epic.
Spec: `initiatives/orchestrator-garden-dashboard/garden-2-foundation/SPEC.md` (relative to the hub).
Stories: 2.1–2.7 (through commit `e569d703`).
Previous summary (garden-1-instance-read): in git history (`19ae2ef8`).

Framework: Playwright (`@playwright/test` 1.62.1, already pinned in `dashboard/package.json`),
Chromium, against the **built** Garden server (`node dist/server/entry.mjs`, the process the image
runs) and a stub instance server. This is the setup ARCHITECTURE.md G-8 describes for
`make e2e-garden`.

What the stories had already landed: 30 vitest files / 625 tests under `dashboard/tests/unit`,
one for each acceptance criterion. Every one of them runs in-process: the routes are called as
functions, the instance client gets a stubbed `fetch`, and the island renders in jsdom. This run
adds the first tests that go through real HTTP, the Astro middleware, the built bundle, a real
browser and a real network hop to an instance.

## Files added

- `dashboard/playwright.config.ts`: two web servers, the stub and the built Garden. Ports come
  from `GARDEN_E2E_PORT` (default 4391) and `GARDEN_E2E_STUB_PORT` (default 4392), per
  ARCHITECTURE.md § 7. Neither is in the forbidden set (4321, 4322, 4340, 4396, 4398, 8000,
  8010). `GARDEN_POLL_SECONDS=1`. The registry lives in a fresh `mkdtemp` folder for each run,
  never in `dashboard/data/`. One worker.
- `dashboard/tests/e2e/config.ts`: ports, URLs and placeholder tokens. The tokens are deliberately
  unmistakable so a spec can grep for them.
- `dashboard/tests/e2e/stub-instance.mjs`: one Node server with five instance scenarios under
  `/i/{scenario}`: `connected` (it serves the name `served-east`), `old`, `unconfirmed`, `silent`
  and `flaky`. It answers only `/healthz`, `/api/v1/overview` and `/api/v1/ping`. It also has a
  request log (`/control/log`) and a down/up switch for `flaky`.
- `dashboard/tests/e2e/garden.ts`: helpers for login, clearing the registry, registering, the
  stub log and the switch.
- `dashboard/package.json`: a new script, `"e2e": "playwright test"`. No dependency changed.

No existing test file was touched (hard rule 1). No shipped template is read (hard rule 6). No
running service was stopped or called (hard rule 9).

## Generated Tests

### API tests — `dashboard/tests/e2e/api.spec.ts` (12 tests)

- [x] Without a session, `/api/health` answers `{status: ok, version: <package version>}` and
  `/api/instances` answers 401 `{"title":"unauthorized"}` (2.2 AC 5).
- [x] A write with a foreign `Origin`, or with none, gets 403 `forbidden origin`. Nothing is
  written and no instance is called (2.2 AC 6, 2.3 AC 10).
- [x] A writing token (the ping answers 200) is refused on `token` with the writing-token line.
  `read.instance_id` is `""`, the body never contains the token, and nothing is saved (2.3 AC 7,
  R9).
- [x] Three tests, each refused with its own field and line and nothing saved (2.3 AC 7, ux-g9):
  a `silent` instance (`api_url`, "No answer…"), an `old` one (`api_url`, "runs 0.9.0, too
  old…") and an `unconfirmed` one (`token`, "could not confirm…").
- [x] A token the instance refuses is not saved and gets "The instance refused this token."
- [x] A checked read token is saved (201, `has_token: true`, with the new id in
  `read.instance_id`). Neither the list nor the read route ever contains the token. The read
  comes back `connected` with the version and the served name. The stub's log shows only `GET`,
  only to that instance's address, and `/healthz` never with a bearer (2.3 AC 4, 2.4 AC 3,
  AC-12).
- [x] An instance whose `/healthz` starts answering 503 reads as `not_answering`, with failure
  `{call: healthz, kind: status, status: 503}` (2.4 AC 2).
- [x] An unknown id gets 404 and calls no instance (2.4 AC 1).
- [x] An Edit to another API address with no token gets 422 on `token`. Adding only a trailing
  slash counts as the same address: the saved token is used and the rename is saved (2.3 AC 5,
  6).
- [x] Delete answers 204 and the entry is gone. A second delete answers 404 (2.3 AC 9).

### E2E tests — `dashboard/tests/e2e/login.spec.ts` (3 tests)

- [x] Without a session, `/instances` leads to the login form only: the lead, a password field,
  and no header links or Log out (2.2 AC 1).
- [x] A wrong token shows "Token not accepted.", stays on `/login` and sets no cookie (2.2 AC 3).
- [x] The Garden token sets `garden_session` (HttpOnly, `SameSite=Strict`, the token not in its
  value) and redirects to `/`. `/instances` then opens. Log out returns to `/login`, after which
  `/instances` redirects again (2.2 AC 2).

### E2E tests — `dashboard/tests/e2e/instances.spec.ts` (6 tests)

- [x] With an empty registry the page shows "No instance registered", the EXPERIENCE § 6 line,
  "Add an instance" and the lead with the configured interval (`every 1 s`) (2.6 AC 10, 12).
- [x] Add and read: the row shows "connected · 1.0.0-beta.14", the served name `served-east`
  beside the registry name, and "saved". This survives a reload, and the page never contains the
  token (2.6 AC 1, 7, 9).
- [x] Five refusals in turn, each shown on its field: writing token, refused token, unconfirmed
  probe, no answer and too old. The token field is empty after each and no row appears (2.6 AC
  2, 3).
- [x] Edit opens with the token empty and its "saved — paste a new one" placeholder. Changing
  the address with no token is refused in the page with the address-changed line. With only a
  trailing slash added, the rename and new web address save on the saved token (2.6 AC 4, 5, 6).
- [x] Remove… names the instance, Keep keeps it, and "Remove east" removes it, leaving the empty
  state (2.6 AC 8).
- [x] Polling in the real browser: a connected instance turns "not answering" after it misses
  reads and turns "connected" again when it answers (2.5 AC 2, P-1).

## Coverage (epic acceptance criteria at e2e level)

- Garden routes: 6 of 6 covered over HTTP: `/login` (POST), `/logout`, `/api/health`,
  `GET|POST /api/instances`, `PUT|DELETE /api/instances/{id}` and
  `GET /api/instances/{id}/read`.
- Pages: `/login` and `/instances` are walked in Chromium. `/` is still the placeholder; the map
  is epic 3.
- Not covered at e2e level, and why:
  - A `too_old` or `token_refused` result from the read route. Registration refuses both, so
    reaching them needs a registry edited by hand or an instance that changes after it is saved.
    They are covered in-process by `read-route.test.ts` and `instances-store.test.ts`.
  - An unreadable `instances.json` and a token sealed with another key. Both need the registry
    file rewritten under a running server; unit tests cover them.
  - `GARDEN_PUBLIC_ORIGIN` behind a TLS proxy: unit tests in `middleware.test.ts`.
  - CAP-1 and CAP-6 (the build gates, the image, compose and release wiring): these are file and
    gate checks with no runtime surface, and they stay with `make lint` and `make test`.

## Run results

- `pnpm --dir dashboard build` (with placeholder secrets), then `pnpm --dir dashboard e2e`: **21
  passed** (5.6 s), run twice.
- `pnpm --dir dashboard lint` (astro check, tsc, eslint, prettier, test pairs, check-env): green.
- `pnpm --dir dashboard test`: 30 files, 625 tests passed. The vitest config already excludes
  `tests/e2e/**`.
- The backend unit tests that mention `dashboard`: 191 passed.

## Next Steps

- Story 3.10 lands `make e2e-garden` and its CI job. Those can run this suite as it is: build,
  then `pnpm --dir dashboard e2e`. It also owns the EXPERIENCE § 10 map flows.
- `dashboard/.dockerignore` lists `vitest.config.ts` but not `playwright.config.ts`. That is
  harmless, since `tests/` is already excluded, but it could be listed when 3.10 touches the
  wiring.
