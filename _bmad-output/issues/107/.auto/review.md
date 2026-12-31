---
status: done
---

## Auto Run Result

Status: done

Checks:

1. **Root cause:** pass.
   - `post_signal` (`api/routers/signals.py:79-94`) now maps with the parked row's kind, its status
     and the Run's rows, read after `handle_signal` commits. That is the same call `GET /runs/{id}`
     makes (`api/routers/run.py:150-157`).
   - It adds no special case for `budget_raise` or for the test's input.
2. **Reproduction:** pass.
   - With `signals.py` restored to `origin/main`, `repro.sh` failed (2 failed).
   - With the fix restored, it passed (2 passed).
   - The file was swapped through a temp copy, without using git stash, and the tree was left
     exactly as found.
   - The tests assert that the POST and the GET return equal lists and that `answer` is present.
     These are behaviour assertions.
3. **Unrelated changes:** none.
   - The hunks are the router fix, the declared revision of one test in `test_session_router.py`,
     the new e2e file named in ANALYSIS.md § End to end, and `.auto/` markers.
   - No dependency, CI or formatting churn.
4. **Existing tests:** pass.
   - One assertion in `test_the_close_refuses_then_releases_once_the_edit_is_confirmed` changed.
     ANALYSIS.md § Blast radius declares the change.
   - The replacement pins the full list and adds equality with the GET, so it is stronger than the
     old assertion.
   - The comment names issue #107 and 2026-12-31.
   - Expect the AD-17 `protected_path` park.
5. **Rules:** pass.
   - Only `api/` changed, and it is still thin: parse, one use case, then reads that already exist.
   - import-linter is green.
   - Tests are in `tests/unit` and `tests/e2e` and use the shared fakes.
   - No secrets.
   - The new comment states a constraint, not narration.
6. **Edge cases:**
   - No parked row (running or terminal Run): `park_row_in` returns `None`, and the code passes
     `None`. `test_signals_router` covers this (`["pause", "cancel"]`, `[]`) and stays green.
   - Missing Run: `handle_signal` raises before the read.
   - A concurrent walker step after the commit could give rows newer than `outcome.run`. This is
     not tested and is recorded in PR.md § Not verified.
   - `GET /runs/{id}/signals` still lacks `park_row_status`. That is out of scope per ANALYSIS.md
     and recorded in PR.md.
7. **Changes since the reproduction commit:** pass.
   - `git diff 1ea67d21` touches only `src/orchestrator/api/routers/signals.py` and
     `tests/unit/test_session_router.py`.
   - Untracked: the e2e file and `fix.md`.
   - No conftest, configuration, marker or runner include/exclude change.

Findings: none blocking. No fixes applied; the change already holds.

Commands:

- `sh _bmad-output/issues/107/repro.sh`: 2 passed.
- `make lint`: exit 0.
- `make test`: exit 0.
  - backend: 16276 passed, 2 skipped;
  - web-client vitest: 4068 passed;
  - dashboard vitest: 929 passed.
- Not run: `make e2e` (needs the `aio-e2e` docker stack).
