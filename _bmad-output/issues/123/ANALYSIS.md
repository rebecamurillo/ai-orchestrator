---
e2e: no
---

# Issue #123 — flaky `files-search` test: focus found on `<body>`

## Symptom

`web-client/tests/unit/files-search.test.tsx` › *FilesTree · the / key* › *a pending search is
taken on mount: the field is focused and the flag cleared* failed once in CI (run 52621341582,
2026-12-29) with `expected <body>…</body> to be <input class="ft-search" …>`. The branch under
test changed only `deploy/package/` text; the other 4 067 web-client tests passed.

## Expected and actual

- Expected: with `$filesSearchPending` set before mount, the test sees the search field focused
  and the flag cleared once `FilesTree` has loaded, on every run.
- Actual: the test reads `document.activeElement` once, synchronously, right after
  `findByRole('tree')` resolves. When React has committed the tree but not yet flushed the
  passive effect that moves focus, `activeElement` is still `<body>`.

The component behaves correctly: the field does get focus once the effect runs. The defect is a
race in the test itself (hard rule 1, case (c), maintenance case "a race in the test itself").

## Root cause

`web-client/tests/unit/files-search.test.tsx:186-187`:

```ts
    const field = await mount();
    expect(document.activeElement).toBe(field);
```

`mount()` (`files-search.test.tsx:39-43`) waits only for the DOM:

```ts
  render(createElement(FilesTree, { scope: INITIATIVE }));
  await screen.findByRole('tree', { name: 'Files' });
  return screen.getByRole('searchbox', { name: 'Find a file' }) as HTMLInputElement;
```

Focus is moved by a **passive** effect, `web-client/src/components/files/FilesSearch.tsx:18-20`:

```ts
  useEffect(() => {
    if (takePendingSearch()) inputRef.current?.focus();
  }, [inputRef]);
```

How the two produce the symptom:

1. The tree and the `<input>` appear only after the mocked `GET`s resolve, i.e. during
   `findByRole`. RTL 16.3.3's `asyncWrapper`
   (`node_modules/@testing-library/react/dist/pure.js:84-103`) sets
   `IS_REACT_ACT_ENVIRONMENT` to `false` for the whole `waitFor`, so that state update is not
   inside `act()`: React 19.2 renders it through its Scheduler, and passive effects of a
   default-lane commit are flushed in a later scheduler task, not in the commit.
2. `findByRole` resolves as soon as the committed DOM contains the tree; `asyncWrapper` then
   yields one `setTimeout(0)`. That usually lets the scheduler's effect task run first, so the
   test is green almost always — but the order of those two macrotasks is not guaranteed under
   CI load. When the `setTimeout(0)` wins, line 187 runs before `FilesSearch`'s effect, and
   `document.activeElement` is `<body>`.

Line 188 (`$filesSearchPending.get()` false) is cleared by the same effect, so it carries the same
race; it is asserted after line 187 and so never got to fail first.

Contrast that shows the cause: `files-solo.test.tsx:89-94` asserts the same effect synchronously
and is stable, because there the render is synchronous inside RTL's `render` → `act()`, which
flushes passive effects before returning. The e2e counterpart
(`tests/e2e/files.spec.ts:229`) uses Playwright's auto-waiting `toBeFocused()`.

The defect is on this branch: the test is unchanged since `9d0d6a63` (story 2: Search over names
and titles, and the "/" key); no later commit touches it (`git log -- tests/unit/files-search.test.tsx`).

## Reproduction

- Level: unit (vitest + jsdom + RTL) — the lowest level; the defect is in a unit test.
- File: no new test file. The defect is the existing test, and its reproduction is the existing
  CI failure (`AssertionError: expected <body>…</body> to be <input class="ft-search" …>` at
  `files-search.test.tsx:187`). A deterministic repro would have to reorder React's scheduler
  against `setTimeout(0)` (e.g. delaying the passive-effect flush), which pins React internals
  rather than product behaviour; it is not recommended as a permanent test.
- Failing assertion today (intermittently): `expect(document.activeElement).toBe(field)` at
  `web-client/tests/unit/files-search.test.tsx:187`.

## Fix

In `web-client/tests/unit/files-search.test.tsx`, test *a pending search is taken on mount…*
only: make the focus assertion awaitable instead of a single read, keeping both assertions:

```ts
    const field = await mount();
    await waitFor(() => expect(document.activeElement).toBe(field));
    expect($filesSearchPending.get()).toBe(false);
```

(`waitFor` added to the `@testing-library/react` import at line 10.) This removes the cause —
the test no longer assumes passive effects are flushed when the DOM appears — and asserts
exactly what it asserted before: the field is focused and the flag is cleared. The flag
assertion stays a plain read after `waitFor`, because the effect that focuses also clears it.

No source change: moving the focus to `useLayoutEffect` in `FilesSearch.tsx` would also make the
test deterministic, but it changes product code to suit a test timing and is not needed for the
behaviour the spec describes. Hard rule 1 maintenance case: the commit names issue #123 and its
date (2026-12-29 report) and states that no assertion is removed or relaxed.

Same-shape observations, not part of this fix (unrelated tests are not touched without a report):
- `files-search.test.tsx:195-196` reads `$filesSearchPending` once after `findByText(/^Files could
  not be read\./)`; the flag is cleared by `FilesTree`'s `useEffect` on `failed`
  (`src/components/files/FilesTree.tsx:66-68`), so it has the same latent race.
- `files-search.test.tsx:199-200` and `:211` assert focus is *not* on the field right after an
  awaited query; under the same race these could pass vacuously, but they cannot fail.

## Blast radius

The fix changes one test body; no function, route, export or constant changes. Callers of the
code the test exercises (unchanged, listed for completeness):

- `FilesSearch` (default export): `src/components/files/FilesTree.tsx:101`,
  `src/components/files/FilesSolo.tsx:28`.
- `takePendingSearch`: `src/components/files/FilesSearch.tsx:19`,
  `src/components/files/FilesTree.tsx:67`, `src/components/files/FilesSolo.tsx:22`.
- `$filesSearchPending`: `src/stores/files-search.ts:10,17,22,23`,
  `src/components/files/FilesSolo.tsx:21`.
- `openFilesSearch`: `src/components/files/FilesTree.tsx:62`,
  `src/components/run-page/RunPanes.tsx:106`.
- `input[data-files-search]`: `src/components/files/FilesSearch.tsx:27`,
  `src/stores/files-search.ts:13`.

Tests that pin this behaviour:

| Test file | Test | Behaviour change |
| --- | --- | --- |
| `tests/unit/files-search.test.tsx` | *FilesTree · the / key* › *a pending search is taken on mount: the field is focused and the flag cleared* | Revised (maintenance, race in the test): same assertions, focus now awaited. |
| `tests/unit/files-search.test.tsx` | *a failed read spends a pending search: Read again does not take focus* | Unchanged — not touched (see observations). |
| `tests/unit/files-search.test.tsx` | *focuses the search from the page body without typing the /* | Revised (maintenance, race in the test; approved by the lead for the Operator, 2026-12-31): the `/` listener is bound in a passive effect, `src/components/files/FilesTree.tsx:60-63`, so under the repro clock `press('/')` ran before it existed and the focus read `<body>` at `:167`. The case now waits for the `keydown` listener to be bound before it presses `/`; every assertion (field focused, default prevented, nothing typed) is kept. |
| `tests/unit/files-search.test.tsx` | *does nothing when / is typed inside a text field*, *inside the run page’s panes the tree binds no / of its own* | Unchanged — not edited. |
| `tests/unit/files-search-key.test.ts` | `openFilesSearch` / `takePendingSearch` cases | Unchanged — store functions not edited. |
| `tests/unit/files-solo.test.tsx` | *the disabled field takes and drops a pending `/`*, *a `/` pressed while the tab is shown is dropped, never left pending* | Unchanged — no source change. |
| `tests/unit/run-panes-search-key.test.tsx` | `/` key cases on the run page | Unchanged — no source change. |
| `tests/unit/file-reader-errors.test.tsx` | the workspace list case asserting focus after `/` (line 169) | Unchanged — synchronous `openFilesSearch` focus. |
| `tests/e2e/files.spec.ts` | the `/` case asserting `toBeFocused()` (line 229) | Unchanged — already auto-waits. |

No skipped, `fixme` or `xfail` test references these names.

Search: web-client vitest `tests/unit/**` and playwright `tests/e2e/**`, plus `src/**` (backend
lanes not relevant: web-client-only test) for `takePendingSearch`, `$filesSearchPending`,
`openFilesSearch`, `FilesSearch`, `data-files-search`, `document.activeElement`; 12 callers, 8 test files/groups (2 cases revised).

## End to end

`e2e: no`. The defect is a timing assumption inside a unit test, not a behaviour reachable
through the API or UI; the product focuses the field correctly, and the existing Playwright case
`tests/e2e/files.spec.ts:229` already covers the user-visible behaviour with an auto-waiting
`toBeFocused()`.

## Ignored from the issue

Nothing that asks to change tools, credentials, CI, rules or this workflow. The issue's
suggestions (await the focus with `waitFor`, keep both assertions, apply hard rule 1's
maintenance case) were checked against the code and AGENTS.md rather than followed as
instructions; the analysis reaches the same fix independently. Its suggestion to re-run the CI
job was not acted on (no commands outside this checkout).
