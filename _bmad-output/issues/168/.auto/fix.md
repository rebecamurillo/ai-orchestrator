---
status: done
---

## Auto Run Result

Status: done

Root cause as ANALYSIS.md names it, fixed in the four places it lists. No existing test changed; no e2e case (ANALYSIS.md: `e2e: no`).

### Files changed

- `backend-api/src/orchestrator/application/jobs/terminal_poll.py` — `_store` now always re-reads under the lock and returns whether the Run is still polled; the threshold path stops before `_record_end_sha` / `terminal_resume` when it is not. The unchanged-count shortcut moved to the below-threshold path only. `run_terminal_poll` logs a `DomainError` for one Run (`terminal poll refused`, with `run_id`) and goes on to the next one. It does not retry (hard rule 7).
- `backend-api/src/orchestrator/application/use_cases/spend.py` — `record_attempt_spend` and `reread_gateway_for_run` now take the clock when each Gateway call is made, before the lock (new `_timed_read` helper). They pass that time to `gateway_read_for`, not `clock.now()` inside the lock. The clock is read just before the call, not after it returns as ANALYSIS.md wrote. That is what the reproduction pins: its fake Gateway moves the clock inside the call to stand in for the lock wait.
- `backend-api/src/orchestrator/application/use_cases/signal_run.py` — `_start_saved_run` first reads the Run without the lock and runs `refuse_stale_stop`, `validate` and the `preflight is None` check in the same order as before. Pre-flight and planning then run with no writer uow open. After that it opens the uow, locks the Run, runs `refuse_stale_stop` and `validate` again, records `started_by_operator` and commits. Enqueue and the `engine_ref` write are unchanged.
- `backend-api/src/orchestrator/application/jobs/worktree_gc.py` — after the git and log work, `_sweep` re-reads the Run with `get_for_update`. If it is still there and not yet swept, it writes only `worktrees_removed` on that copy and then stamps the logs. It commits in every case.
- `backend-api/tests/unit/application/test_worktree_gc_locked_reread.py` (new) — covers the new "already swept / gone under the lock" branch. It is needed for the 100 % branch coverage gate.

### Commands

- `sh _bmad-output/issues/168/repro.sh` — 6 passed.
- `make lint` — exit 0. The first run failed on `ruff format` for `spend.py`; after formatting it, it passed.
- `make test` — exit 0. Backend: 16735 passed, 2 skipped, domain/application coverage 100 %. web-client: 4083 passed. dashboard: 929 passed. The first run failed only on the 100 % coverage gate (`worktree_gc.py` 107->110); the new test file fixed it.
- `git diff d278d87f7 -- repro.sh repro-files.txt <listed test files>` — empty (no reproduction file changed).
