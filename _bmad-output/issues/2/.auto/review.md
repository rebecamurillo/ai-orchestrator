---
status: done
---

## Auto Run Result

Status: done

### Checks

1. **Root cause.** The cause named in ANALYSIS.md is removed.
   - The writers `signal_effects._continue` and `apply_consult._accept` now store accepts under `row.frame or ""` in `run.frame_accepts`.
   - Every check site reads `accepted_for(legacy, frame_accepts, row.frame)`: `agent_tail`, both `git_commit` sites, `git_merge_edits`, `git_push`, `conversation_close` and `record_trajectory`.
   - No special case depends on the test's input.
   - `grep accepted_paths backend-api/src` finds no remaining Run-wide subtraction.
2. **The reproduction fails without the fix.**
   - I reverse-applied the production diff and the revised tests with `git apply -R`. The revised tests had to be reverted too, because the reproduction imports `test_consult_review_apply`, which now imports `all_accepted`.
   - repro.sh then gave 3 failed, 7 passed, on `parks_on(None, …)`.
   - I re-applied the diff and confirmed the tree was restored byte for byte (`git status` and the diff were both compared).
   - The tests assert the park kind and the path named in the reason, which is behaviour.
3. **Nothing unrelated changed.** Every hunk is the storage, writers, reader, check sites, API union, migration, docstrings or the declared tests. There is no dependency, CI or formatting churn.
4. **Existing test changes match the declaration.** All 14 revised assertions are the ones listed in ANALYSIS.md § Blast radius.
   - Each replacement is at least as strict: an exact `frame_accepts` dict plus `accepted_paths == ()`.
   - The no-duplicate tests also assert the `all_accepted` union, which equals the old tuple.
   - Each revision names issue #2 and the triage dates.
   - The `test_consult_approval_loop` helper change is the declared harness change.
5. **Repository rules hold.**
   - Layering: `make lint` passes import-linter, so `application` imports no I/O.
   - The migration is new (0052, after 0051), and the `dbos` schema is untouched.
   - The API shape is unchanged, so `pnpm gen:api` shows no drift.
   - Test pairs hold, and there are no secrets.
6. **Edge cases.**
   - A row outside any loop uses the `""` scope.
   - A NULL or missing column reads as `{}`, with a unit test.
   - A pre-fix list stays Run-wide, with a guard test.
   - Duplicates are removed in both writers.
   - An `epics[i]` row is its own scope, as documented in ANALYSIS.md.
   - Concurrency is unchanged: each signal still writes the Run in one unit of work.
7. **Reproduction unchanged since it was committed.**
   - `git diff 162054f2` touches only the six declared test modules, plus the new untracked `test_run_frame_accepts.py` and e2e `test_accept_scope.py`.
   - repro.sh, `test_accept_scoped_to_frame.py`, conftest, fixtures and the runner config are untouched. There are no skip or xfail markers.

### Findings and fixes

- **Nit, fixed.** Two docstrings that ANALYSIS.md lists for rewording still described the Run-wide list.
  - `steps/agent_workdir.py:44` said the spelling "keeps `run.accepted_paths` a single flat list". It now names `run.frame_accepts`, reflowed to 100 columns.
  - `steps/git_commit.py:52` now says "the accepted files".
- **Outside this defect, not fixed.** fix.md records a separate gap: on a frame's first agent attempt, a self-committed edit to an existing test is not parked. PR.md lists it under Not verified, for its own issue.

### Commands run after the fixes

- `sh _bmad-output/issues/2/repro.sh`: 10 passed.
- `make lint`: exit 0.
- `make test`: exit 0. Backend 16295 passed, 2 skipped; web-client 4068 passed; dashboard 929 passed.
