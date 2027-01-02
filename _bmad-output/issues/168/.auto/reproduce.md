---
status: done
---

## Auto Run Result

Status: done

Test files (backend unit, shared fakes, no Postgres, no network):

- `backend-api/tests/unit/application/test_terminal_poll_cancelled_at_threshold.py` (item 1)
  - a Run cancelled mid-fire at the threshold is neither resumed nor given an `end_sha`
  - a refusal for one Run (cancel landing between the counter write and `terminal_resume`) does not stop the poll of the next Run
- `backend-api/tests/unit/application/test_spend_read_time.py` (item 2)
  - `record_attempt_spend` and `reread_gateway_for_run` stamp each `read_at` with the time of its own Gateway call
- `backend-api/tests/unit/application/test_start_signal_lock.py` (item 3)
  - no `ls_remote` while `start` holds the Run's lock; Run still locked, recorded and enqueued
- `backend-api/tests/unit/application/test_worktree_gc_stale_copy.py` (item 4)
  - a `last_opened_at` written during the sweep survives; `get_for_update` is taken

(`label` was not used for item 4: `FakeRunRepository.update` already preserves the label, so it could not show the stale write.)

`sh _bmad-output/issues/168/repro.sh` exits 1. Last lines:

```
E           orchestrator.domain.errors.Conflict: signal terminal_resume invalid for status cancelled / park blocked
E           orchestrator.domain.errors.Conflict: signal terminal_resume invalid for status cancelled / park blocked
E         At index 0 diff: datetime.datetime(2026, 1, 1, 0, 1, tzinfo=datetime.timezone.utc) != datetime.datetime(2026, 1, 1, 0, 0, tzinfo=datetime.timezone.utc)
E       AssertionError: assert {UUID('000000...one.utc), ...} == {UUID('000000...one.utc), ...}
E       assert not True
E        +  where True = any([True, True, True, True, True, True])
E       AssertionError: assert None == datetime.datetime(2026, 9, 6, 23, 55, tzinfo=datetime.timezone.utc)
FAILED tests/unit/application/test_terminal_poll_cancelled_at_threshold.py::test_a_run_cancelled_mid_fire_at_the_threshold_is_neither_resumed_nor_given_an_end_sha
FAILED tests/unit/application/test_terminal_poll_cancelled_at_threshold.py::test_a_refusal_for_one_run_does_not_stop_the_poll_of_the_next_run_in_the_fire
FAILED tests/unit/application/test_spend_read_time.py::test_record_attempt_spend_stamps_the_read_with_the_time_of_the_gateway_call
FAILED tests/unit/application/test_spend_read_time.py::test_reread_gateway_for_run_stamps_each_read_with_the_time_of_its_own_call
FAILED tests/unit/application/test_start_signal_lock.py::test_no_ls_remote_is_made_while_the_start_signal_holds_the_runs_lock
FAILED tests/unit/application/test_worktree_gc_stale_copy.py::test_a_column_written_during_the_sweep_survives_the_worktrees_removed_write
6 failed in 0.30s
```
