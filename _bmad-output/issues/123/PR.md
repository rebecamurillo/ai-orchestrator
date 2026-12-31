# fix: files-search focus tests read effects before they ran (#123)

## Defect

`web-client/tests/unit/files-search.test.tsx` › *FilesTree · the / key* › *a pending search is
taken on mount: the field is focused and the flag cleared* failed once in CI (2026-12-29) with
`expected <body>…</body> to be <input class="ft-search" …>`. The product focuses the field. The
test read the focus before React had run the effect that moves it.

## Root cause

Two cases in the file read state that a passive effect sets, and they read it synchronously
right after `findByRole('tree')` resolves (`files-search.test.tsx:187` and `:166-167` before
this change). Under RTL's `asyncWrapper` that render is not inside `act()`, so React 19 may
flush the passive effects in a later Scheduler task than the commit. On a loaded runner the
test can resume first.

- Pending-search case: `FilesSearch`'s `useEffect` moves the focus
  (`web-client/src/components/files/FilesSearch.tsx:18-20`).
- `/` key case: `FilesTree`'s `useEffect` binds the `keydown` listener
  (`web-client/src/components/files/FilesTree.tsx:60-63`), so `press('/')` could run before the
  listener existed.

## Fix

Only tests changed. No product code changed (no `useLayoutEffect`).

- Pending-search case: `await waitFor(() => expect(document.activeElement).toBe(field))`, then
  the flag assertion as before.
- `/` key case: a spy on `document.addEventListener` waits until a `keydown` listener has been
  added. The test then presses `/` once and asserts as before.

## Tests

- Reproduction: `web-client/tests/unit/files-search-pending-focus-awaited.test.tsx` is new and
  is run by `_bmad-output/issues/123/repro.sh`. It imports `files-search.test.tsx` and runs it
  with `performance.now` and `setImmediate` adjusted, so React's Scheduler yields after the
  commit and its next task runs 50 ms late. With the original `files-search.test.tsx` it fails
  at `:187` (`activeElement` is `<body>`). With this change it passes. Both results were
  checked again in review.
- Existing test revised: *a pending search is taken on mount: the field is focused and the flag
  cleared*. The focus moves in a passive effect, so the focus assertion is now awaited. Both
  assertions are kept. This is hard rule 1's maintenance case (a race in the test itself), and
  the case names issue #123.
- Existing test revised: *focuses the search from the page body without typing the /*. The `/`
  listener is bound in a passive effect (`FilesTree.tsx:60-63`), so under the repro clock the
  case failed at `:167`. It now waits for the listener to be bound before it presses `/`. Every
  assertion is kept (field focused, default prevented, nothing typed). The lead approved this
  for the Operator on 2026-12-31, and the case names issue #123.
- No other test changed.
- `make lint` passed. `make test` passed: backend 16315 passed and 2 skipped, web-client 4083
  passed, dashboard 929 passed.
- End to end: none added (`e2e: no`). `tests/e2e/files.spec.ts:229` already waits for the focus
  with `toBeFocused()`.

## Not verified

- The CI ordering itself. The repro forces it with a test clock; it does not reproduce a loaded
  CI runner.
- The same kind of race still exists in *a failed read spends a pending search: Read again does
  not take focus* (`files-search.test.tsx`, flag read after `findByText`). It has not been seen
  to fail, and this change does not touch it.
- `make e2e-api`, `make e2e-ui` and `make durability` were not run. No product code changed.
