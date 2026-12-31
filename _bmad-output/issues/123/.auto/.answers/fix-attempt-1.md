---
status: blocked
---

## Auto Run Result

Status: blocked

The declared fix is applied and the reproduction passes. `make test` still fails, because a
second case in the same file has the same race and ANALYSIS.md lists that case as unchanged.

Files changed:
- `web-client/tests/unit/files-search.test.tsx`: `waitFor` added to the RTL import. The case
  *a pending search is taken on mount: the field is focused and the flag cleared* now awaits
  the focus with `await waitFor(() => expect(document.activeElement).toBe(field))`. Its flag
  assertion is unchanged. The case names issue #123 (2026-12-29). No assertion is removed or
  relaxed.

Commands:
- `sh _bmad-output/issues/123/repro.sh`: failed before the change (files-search.test.tsx:187,
  activeElement was `<body>`). Passes after it (1 passed, 14 skipped).
- `make lint`: passed (exit 0).
- `make test`: failed (exit 2). 1 failed, 4082 passed. The failure is
  `tests/unit/files-search-pending-focus-awaited.test.tsx > FilesTree · the / key > focuses the
  search from the page body without typing the /`, at `tests/unit/files-search.test.tsx:167`
  (`expect(document.activeElement).toBe(field)`).

What I found:
- The repro file runs the whole of `files-search.test.tsx` under the loaded-runner clock. Only
  `repro.sh` narrows it with `-t`; `make test` does not.
- ANALYSIS.md lists the case *focuses the search from the page body without typing the /* as
  "Unchanged — synchronous key path". That is wrong. The `/` listener is bound in a passive
  effect, `web-client/src/components/files/FilesTree.tsx:60-63`
  (`useEffect(() => bindRunKeys(...), [loaded])`). So `press('/')` at
  `files-search.test.tsx:166` can run before the listener exists, and the assertion at
  `files-search.test.tsx:167` sees `<body>`. This is the same race as the one at :187.
- There are two ways to make `make test` pass, and neither is permitted as things stand:
  - Revise the :165-167 case to await the binding. That edits an existing test that
    ANALYSIS.md does not declare.
  - Change product code, for example moving that binding to `useLayoutEffect`. ANALYSIS.md
    rejects that kind of change explicitly.

Blocking condition: make test fails at web-client/tests/unit/files-search.test.tsx:167 (the "/" key case, `expect(document.activeElement).toBe(field)`) under the repro clock: the `/` listener is bound in a passive effect (FilesTree.tsx:60-63), and ANALYSIS.md does not declare a revision of this test.

## Human Answer

2026-12-31T22:15:31.977893Z · operator

Approved by the lead for the Operator, 2026-12-31. Take the first way: revise the existing case `focuses the search from the page body without typing the /` (web-client/tests/unit/files-search.test.tsx:165-169) so it waits for the `/` listener to be bound before it relies on it. It is the same race as the declared case, in the test and not in the product: a person presses `/` long after mount. Conditions: revise exactly this one case and no other; keep every assertion it has today (the field is focused, the `/` is not typed into it) and do not relax or remove any; change only when the assertions are evaluated; name issue #123 (2026-12-31) in the case; add the case to ANALYSIS.md under Blast radius as a declared revision and to PR.md under `## Tests` as an existing test revised, with the reason (the listener is bound in a passive effect, FilesTree.tsx:60-63). Do not change product code: no `useLayoutEffect`. If any other case or file fails, do not edit it: stop blocked and name it.
