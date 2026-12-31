---
status: done
---

## Auto Run Result

Status: done

Each `except GitError` handler in `git.worktree`, `git.sync`, `git.push` and `git.merge` now reads
`error.timeout_seconds` (the port's field, as `git.submodule` already does) and parks with a
`… timed out after {seconds} s` sentence when it is set; a non-timeout `GitError` keeps its
current sentence. Park kinds, `output_ref`, the push `retry.max` loop and `_catch_up` are unchanged.

Files changed:
- backend-api/src/orchestrator/application/steps/git_worktree.py — `BASE_CLONE_TIMED_OUT`, `WORKTREE_OPEN_TIMED_OUT`, `_reason`; `_git_failed` takes the error
- backend-api/src/orchestrator/application/steps/git_sync.py — `TIMED_OUT`, `sync_failed(error)`
- backend-api/src/orchestrator/application/steps/git_push.py — `PUSH_TIMED_OUT`, `SYNC_TIMED_OUT`, `_push_failed`; retry-signal sync uses `git_sync.sync_failed`
- backend-api/src/orchestrator/application/steps/git_merge.py — `TIMED_OUT`; `_conflict` takes `timeout_seconds`

No existing test changed; no repro file changed. ANALYSIS.md says `e2e: no`, so no e2e case added.

Commands:
- `sh _bmad-output/issues/108/repro.sh` — 9 passed
- `make lint` — exit 0 (after fixing a PLR0911 and two E501 the first draft raised)
- `make test` — exit 0: backend 16283 passed, 2 skipped, domain+application coverage 100 %; web-client 4068 passed; dashboard 929 passed
