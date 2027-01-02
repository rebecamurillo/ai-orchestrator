---
status: done
---

## Auto Run Result

Status: done

Level: unit (pytest, shared fakes, no Postgres), as ANALYSIS.md names.

Test files:
- backend-api/tests/unit/application/test_terminal_poll_end_sha_under_lock.py
- backend-api/tests/unit/application/test_spend_read_time_after_call.py

Each of the six tests fails today on its behaviour assertion (no import, setup or fixture error):
- terminal poll: `end_sha` is written after a cancel that lands after the counter commit (Run status at write `['cancelled']`, expected `['needs_you']`). A cancel while HEAD is read still gets `end_sha` written and the counter spent. Two commits are made before `signal_run` where one is expected.
- spend: `read_at` is the call's start time (T0), not its return time (T0+7s), in `record_attempt_spend` and in `reread_gateway_for_run`. An overlapping read that started first and returned last sorts as older, so its fresher figure loses.

Not added: the analysis's "cancel after the locked commit, the next Run still polls" guard. It passes today, so it cannot reproduce the defect. After the fix, the first terminal test (cancel injected at the locked commit, `signal_run` refuses) covers the `except DomainError` branch.

Last lines of `sh _bmad-output/issues/172/repro.sh` (exit 1):

```
=========================== short test summary info ============================
FAILED tests/unit/application/test_terminal_poll_end_sha_under_lock.py::test_a_cancel_after_the_counter_commit_finds_end_sha_already_written_under_the_lock
FAILED tests/unit/application/test_terminal_poll_end_sha_under_lock.py::test_a_cancel_while_head_is_read_writes_neither_the_counter_nor_end_sha
FAILED tests/unit/application/test_terminal_poll_end_sha_under_lock.py::test_end_sha_and_the_spent_counter_are_written_in_one_commit
FAILED tests/unit/application/test_spend_read_time_after_call.py::test_record_attempt_spend_stamps_the_read_with_the_time_the_call_returned
FAILED tests/unit/application/test_spend_read_time_after_call.py::test_reread_gateway_for_run_stamps_each_read_with_the_time_its_own_call_returned
FAILED tests/unit/application/test_spend_read_time_after_call.py::test_a_read_that_started_first_and_returned_last_is_the_newest_and_sets_the_figure
6 failed in 0.34s
```
