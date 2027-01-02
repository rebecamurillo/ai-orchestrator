# fix: Run writers acting on stale copies or holding the Run lock too long (#168)

## Defect

Four follow-ups of #145, left after #167:

1. **Terminal poll.** If a Run was cancelled or released while a `terminal_poll` fire was running, and its clean-poll count reached the threshold, the poll still rewrote the attempt's `end_sha` and sent `terminal_resume`. `signal_run` refused with `Conflict`. The exception ended the fire, so the Runs after it in the list were not polled until the next fire.
2. **Gateway read time.** `gateway_read.read_at` was the time the Run lock was acquired, not the time of the Gateway call. An older read could get a later `read_at` than a newer read another writer committed first. Readers then took it as the newest read (`metrics/live.py`, `gateway_comparison.py`, `spend_figures.py`).
3. **`start` signal.** `start` held the Run's row lock during pre-flight and planning, and planning calls `Git.ls_remote`. A `cancel` or a detail read of that Run waited on the remote.
4. **Worktree collector.** `worktree_gc` wrote back the copy of the Run it had listed before the git and file work. A `last_opened_at` or label written in the meantime was lost.

## Root cause

1. `backend-api/src/orchestrator/application/jobs/terminal_poll.py:127-130` (base): `_store` re-read the Run under its lock and returned early when the Run was no longer polled. It returned `None`, so `_poll_one` could not tell that case from a write and went on to `_record_end_sha` and `signal_run` with its stale copy. `run_terminal_poll` (`:99-101`) had no guard around `_poll_one`.
2. `backend-api/src/orchestrator/application/use_cases/spend.py:97` and `:131` (base): the Gateway is read before the lock, and the read was then stamped with `ports.clock.now()` taken inside the lock.
3. `backend-api/src/orchestrator/application/use_cases/signal_run.py:200-212` (base): `require_run(..., lock=True)` came before `preflight_and_plan`, in the same `with writers.uow:` block, so the lock was held until the commit. Pre-flight already runs on its own unit of work (`api/providers.py:374,386`).
4. `backend-api/src/orchestrator/application/jobs/worktree_gc.py:105` (base): `ports.runs.update(run.model_copy(...))` on the copy from `ports.runs.list()` (`:79`), read without a lock, which overwrites every column.

## Fix

1. `terminal_poll.py`: `_store` always re-reads the Run under its lock and returns `False` when the Run is no longer `needs_you` with `terminal_session` set. At the threshold, `_poll_one` returns before `_record_end_sha` and `terminal_resume` when `_store` returns `False`. The "count unchanged, no write" shortcut now applies only below the threshold. `run_terminal_poll` catches a `DomainError` from one Run, logs `terminal poll refused` with `run_id`, and moves on to the next Run. Nothing is retried; the Run waits for the next fire.
2. `spend.py`: `record_attempt_spend` and `reread_gateway_for_run` read the clock when each Gateway call starts, before the lock (new helper `_timed_read`), and pass that time to `gateway_read_for`. ANALYSIS.md said to read the clock after the call returns; the clock is read just before the call instead. Either way the time is taken before the lock wait.
3. `signal_run.py::_start_saved_run`: reads the Run without the lock and runs `refuse_stale_stop`, `validate` and the missing-preflight check on it, in the same order as before. Pre-flight and planning then run with no writer unit of work open. Then the Run is locked, `refuse_stale_stop` and `validate` run again on the locked copy, `started_by_operator` is recorded and the change is committed. Enqueue and the `engine_ref` write are unchanged.
4. `worktree_gc.py::_sweep`: after the git and log work, re-reads the Run with `get_for_update`. If the Run still exists and is not yet swept, it writes `worktrees_removed` on that copy, stamps the logs removed, and commits. It commits in every case.

No port, schema, contract, migration, setting or template changed. No status writer was added.

## Tests

- Reproduction: `sh _bmad-output/issues/168/repro.sh` runs four new unit test files on the shared fakes:
  - `backend-api/tests/unit/application/test_terminal_poll_cancelled_at_threshold.py` (2 tests)
  - `backend-api/tests/unit/application/test_spend_read_time.py` (2 tests)
  - `backend-api/tests/unit/application/test_start_signal_lock.py` (1 test)
  - `backend-api/tests/unit/application/test_worktree_gc_stale_copy.py` (1 test)

  With the production change reverted: 6 failed (`Conflict` raised out of the fire, `read_at` one minute late, `ls_remote` called under the lock, `last_opened_at` lost). With the fix: 6 passed.
- New test file `backend-api/tests/unit/application/test_worktree_gc_locked_reread.py` covers the branch where the locked re-read finds the Run already swept or gone. It is needed for the 100 % branch coverage gate on `orchestrator.application`.
- No existing test changed.
- No end-to-end case was added (ANALYSIS.md `e2e: no`): each defect is a race that neither `make e2e-api` nor `make e2e-ui` can make happen on demand.
- `make lint`: exit 0. `make test`: exit 0. Backend 16735 passed, 2 skipped, domain/application branch coverage 100 %. web-client 4083 passed. dashboard 929 passed.

## Not verified

- Nothing was run against PostgreSQL. The locking behaviour of the real `get_for_update` (`SELECT … FOR UPDATE`) and the real DBOS scheduling were not exercised. `make e2e-api`, `make e2e-ui` and `make durability` were not run.
- A `cancel` that lands between the terminal poll's counter write and its `terminal_resume` still gets the attempt's `end_sha` written before the signal is refused. That refusal is logged and no longer ends the fire; the `end_sha` write is not undone.
- Two `start` signals on the same Run can still both pass the locked re-validation when the second one takes the lock after the first one commits and before the first one writes `engine_ref`. The base code had the same window (enqueue and `engine_ref` happen after the commit). This change does not address it.
