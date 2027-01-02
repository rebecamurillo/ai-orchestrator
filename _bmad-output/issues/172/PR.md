# fix: end_sha written after a cancel, gateway reads stamped at call start (#172)

## Defect

Two windows left behind by #168 in backend-api:

1. **Terminal poll.** When a Run was cancelled (or its terminal session released) just after the threshold poll committed its counter, the parked attempt's `end_sha` was still written. The `terminal_resume` that followed was correctly refused, but an attempt row had been changed on a Run that was already `cancelled`.
2. **Gateway read time.** Each `gateway_read` carried the time its Gateway call *started*. Of two overlapping reads of one attempt, the one that started first and returned last holds the fresher figure but the older `read_at`, so it sorted as older (`ORDER BY read_at DESC, id DESC`) and `figures_of` picked the staler figure for the Run's gate columns.

## Root cause

1. `backend-api/src/orchestrator/application/jobs/terminal_poll.py:133-136` (on `origin/main`): `_store` wrote the counter under `runs.get_for_update` and a status check, committed and released the lock; `_record_end_sha` then read HEAD and wrote `end_sha` in a second unit of work with no row lock and no check of `status` or `terminal_session`. A cancel committed between the two commits was invisible to the second write.
2. `backend-api/src/orchestrator/application/use_cases/spend.py:94-95` and `:145-146` (on `origin/main`): `read_at = ports.clock.now()` was taken before `ports.gateway.spend_for_attempt(...)`, which can wait up to 10 s per page. The tie-breaking UUIDv7 was minted later, inside the Run's lock (`:99`, `:132`), so same-tick reads were ordered by lock acquisition, not by return.

## Fix

- `terminal_poll.py`: on the threshold path, the latest agent attempt and `git.head_sha(worktree)` are read before the lock by `_closed_attempt` (replaces `_record_end_sha`; returns the attempt with `end_sha` set to HEAD, or `None` when there is no attempt, no HEAD, or `end_sha` already is HEAD). `_store` takes that attempt and writes it in its existing locked, status-checked unit of work, in the same commit as the counter. A cancel before the lock means nothing is written; a cancel after the commit is refused by `signal_run`. No git I/O happens while the row lock is held. Docstrings and the `_store` comment updated.
- `spend.py`: `record_attempt_spend` and `_timed_read` call the Gateway first, then take `read_at` and the read id; the id is passed to `gateway_read_for` instead of being minted inside the lock.

No port, schema, migration, route, setting or contract changes.

## Tests

- Reproduction (`_bmad-output/issues/172/repro.sh`, unit level, shared fakes):
  - `tests/unit/application/test_terminal_poll_end_sha_under_lock.py` (3 tests: `end_sha` written only while the Run is `needs_you`; a cancel while HEAD is read writes neither counter nor `end_sha`; counter and `end_sha` in one commit before `signal_run`).
  - `tests/unit/application/test_spend_read_time_after_call.py` (3 tests: `read_at` is the return time in `record_attempt_spend` and in `reread_gateway_for_run`; an overlapping read that started first and returned last lists newest and sets `gateway_spend_usd`).
  - With the two production files restored to `HEAD` (the repro commit): 6 failed. With the fix: 6 passed.
- Added in review: `tests/unit/application/test_terminal_poll_refusal_after_commit.py`. A cancel injected right after the first Run's locked commit is refused by `signal_run` (`DomainError`), and the second Run in the same fire is still resumed. This keeps #168's "a refusal for one Run does not stop the others" asserted on the `except DomainError` path, which the existing test no longer reaches.
- Existing tests changed:
  - `tests/unit/application/test_spend_read_time.py` (both tests): declared in ANALYSIS.md (issue #172, 2027-01-02) — `read_at` moves from the call's start to its return. The fake call now advances the clock for its own duration and records its return time, and the lock wait is simulated by advancing the clock in `get_for_update`; the assertions pin the return time (`T0 + 10s`), so a stamp taken before the call or at the lock would both fail.
  - `tests/unit/application/test_terminal_poll_cancelled_at_threshold.py`: only an in-test comment that became false (the refusal now comes from the locked re-read, not from `signal_run`); assertions unchanged, #172 cited.
- `make lint`: exit 0. `make test`: exit 0 (backend 16767 passed, 2 skipped, branch-coverage gate held; dashboard 4083 passed; web-client 929 passed).
- No end-to-end case (ANALYSIS.md `e2e: no`): both defects are interleavings an e2e run cannot place deterministically.

## Not verified

- No run against PostgreSQL: the row lock and single-commit behaviour are checked with `FakeUnitOfWork` and the fake repositories only; `make e2e-api`, `make e2e-ui` and `make durability` were not run.
- The parked attempt is still read before the lock and written under it (as before the fix, read and write were already in separate scopes); a concurrent writer of that attempt row between the read and the locked write was not exercised.
- Ordering of reads in the SQL adapter (`facts.py`) is unchanged and was not re-tested beyond the existing unit suite.
