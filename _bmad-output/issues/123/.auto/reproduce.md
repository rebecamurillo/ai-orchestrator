---
status: done
---

## Auto Run Result

Status: done

Test file: `web-client/tests/unit/files-search-pending-focus-awaited.test.tsx` (unit, vitest + jsdom + RTL).

How it reproduces: the new file imports the existing `tests/unit/files-search.test.tsx` and does not change it. That way the existing case *a pending search is taken on mount: the field is focused and the flag cleared* runs under the scheduling a loaded CI runner can produce. The file changes nothing in React itself. It only adjusts two timing functions in the test environment, `performance.now` and `setImmediate`, before React loads. From the moment the tree is in the DOM, every React Scheduler frame looks used up, so the Scheduler yields right after the commit. The first task it posts after that runs 50 ms late, and that task is the one that runs `FilesSearch`'s focus effect. `repro.sh` selects only that case with `-t`.

- Unchanged test: fails 8 runs out of 8, with the CI assertion at `files-search.test.tsx:187`.
- With the fix from ANALYSIS.md applied temporarily (`await waitFor(() => expect(document.activeElement).toBe(field))`): passes 6 runs out of 6. The existing file was then restored, and `git status` shows it unchanged.
- prettier, eslint and tsc pass on the new file.

Note: once the existing test is fixed, this file runs that case a second time under forced scheduling. Keep it as a regression guard or drop it with the fix.

Last lines of `sh _bmad-output/issues/123/repro.sh` (exit 1):

```
 FAIL  tests/unit/files-search-pending-focus-awaited.test.tsx > FilesTree · the / key > a pending search is taken on mount: the field is focused and the flag cleared
AssertionError: expected <body><div>…(1)</div></body> to be <input class="ft-search" …(5)></input> // Object.is equality
 ❯ tests/unit/files-search.test.tsx:187:36
    186|     const field = await mount();
    187|     expect(document.activeElement).toBe(field);
       |                                    ^
    188|     expect($filesSearchPending.get()).toBe(false);
 Test Files  1 failed (1)
      Tests  1 failed | 14 skipped (15)
```
