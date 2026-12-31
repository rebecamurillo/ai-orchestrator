---
status: done
---

## Auto Run Result

Status: done

Checks:
1. Root cause: done. The defect is a race in the test, and the fix is at the location
   ANALYSIS.md names (`files-search.test.tsx:187`): the focus is now awaited with `waitFor`.
   The second case (`:166-167`, listener bound in `FilesTree.tsx:60-63`) was declared through
   the Operator's answer of 2026-12-31 and is fixed the same way. Neither fix special-cases the
   test's input, and no product code changed.
2. Reproduction: done. I restored `files-search.test.tsx` from the base `f52c6b78`, and
   `repro.sh` failed (1 failed, 14 skipped). With the fix restored it passed (1 passed). The
   tree is back as I found it.
3. Unrelated changes: none. Against the merge-base, the diff is the issue folder, the new repro
   test and `files-search.test.tsx`. The backend hunks in `git diff origin/main` come from
   newer commits on origin/main (#132, #133), not from this branch.
4. Existing tests: two cases revised, both declared in ANALYSIS.md, the second one approved by
   the Operator. No assertion was removed or relaxed. Only when the assertions run changed, and
   each case names #123 with its date.
5. Rules: hold. The new test is in `tests/unit/`, there are no secrets, and the comments state
   the hazard.
6. Edge cases: the same latent race in the failed-read case (flag read after `findByText`) is
   out of scope. ANALYSIS.md records it and the Operator ruled "revise exactly this one case".
   I mention it in PR.md under Not verified. Nit: `bound.mockRestore()` is skipped if `waitFor`
   throws. The spy passes calls through to the original, so this is harmless.
7. Since `8c5577c5`, only `files-search.test.tsx`, ANALYSIS.md and the `.answers` file changed.
   No config, setup, fixture, skip/xfail or include/exclude change.

Fixed in review: PR.md was missing `## Not verified`. I rewrote PR.md with that section, the
title format and the command results.

Commands: `repro.sh` passed. `make lint` passed (exit 0). `make test` passed (exit 0):
backend 16315 passed and 2 skipped, web-client 4083 passed, dashboard 929 passed.
