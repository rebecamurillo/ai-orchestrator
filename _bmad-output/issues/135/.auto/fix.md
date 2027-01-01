---
status: done
---

## Auto Run Result

Status: done

Both root causes in ANALYSIS.md confirmed and removed; e2e: no (per ANALYSIS.md), so no e2e case added.

- A: `origin_holds` (new, `infrastructure/git/catch_up.py`) runs `ls-remote --exit-code --heads origin -- refs/heads/{branch}` through `_run`: exit 0 held, exit 2 not held, any other exit re-raises. Used by `sync`, `merge` and `catch_up`; `_origin_holds` removed.
- B: `GitError` moved to `domain/ports/git_error.py` (re-exported from `domain/ports/git.py` via `__all__`) with `diverged` and `unmerged_paths`. `sync` marks a refused `merge --ff-only` diverged when `HEAD` is not an ancestor of `FETCH_HEAD`; `_with_conflicts` records unmerged paths and copies `timeout_seconds`. Executors: `sync_failed` → `sync failed: {last line}` unless diverged; `_push_failed` → `push rejected…` only with a `! [rejected]`/`! [remote rejected]` line, else `push failed: {last line}`; `git.merge` with no unmerged path and no timeout parks `misconfigured` `merge failed: {last line}`; `git.worktree` fetch of an existing base says `base fetch failed` (its timeout wording unchanged, pinned by `test_git_kinds_timeout.py`); attach catch-up timeout adds `· timed out after N s` to the `done` reason. Shared `last_line` (300-char cut) in `git_sync.py`.

Files changed:
- backend-api/src/orchestrator/domain/ports/git_error.py (new)
- backend-api/src/orchestrator/domain/ports/git.py
- backend-api/src/orchestrator/infrastructure/git/catch_up.py
- backend-api/src/orchestrator/infrastructure/git/worktrees.py
- backend-api/src/orchestrator/application/steps/git_sync.py
- backend-api/src/orchestrator/application/steps/git_push.py
- backend-api/src/orchestrator/application/steps/git_merge.py
- backend-api/src/orchestrator/application/steps/git_worktree.py
- backend-api/tests/unit/test_git_error_causes.py (new: pairs git_error.py; origin_holds exit codes; catch_up fetch failure after a successful ls-remote; diverged vs non-diverged ff refusal; unmerged paths on a real conflict)
- Revised under ANALYSIS.md "Blast radius → Revised", each citing issue #135 and the lead's decision of 2027-01-01:
  - backend-api/tests/unit/test_git_sync_executor.py (fixture error marked diverged)
  - backend-api/tests/unit/test_git_sync_step_log.py (fixture error marked diverged)
  - backend-api/tests/unit/test_git_push_executor.py (fixture error marked diverged)
  - backend-api/tests/unit/test_git_merge_executor.py (`a_conflict()` carries unmerged path `src/app.py`)
  - backend-api/tests/unit/test_git_worktree_executor.py (`BASE_CLONE_FAILED` → `BASE_FETCH_FAILED`)

Reproduction files (repro.sh, repro-files.txt, both listed tests) unchanged.

Commands:
- `sh _bmad-output/issues/135/repro.sh` — 12 passed (exit 0)
- `make lint` — exit 0 (ruff, mypy, import-linter, test pairs, eslint, prettier, tsc, env checks)
- `make test` — exit 0: backend 16492 passed, 2 skipped; domain+application coverage 100 %; web-client 4083 passed; dashboard 929 passed
