---
status: done
---

## Auto Run Result

Status: done

Test files (unit, shared fakes; no production code, existing test or fixture changed):
- backend-api/tests/unit/application/test_dependency_park_locked.py
- backend-api/tests/unit/application/test_spend_reread_lock.py
- backend-api/tests/unit/application/test_terminal_poll_stale_run.py

Repro: `sh _bmad-output/issues/145/repro.sh` (uv run pytest on those three files) exits 1 today;
all 11 tests fail on their behaviour assertions (a cancelled, enqueued or no-longer-dependent
dependent is overwritten with `needs_you`; no `get_for_update` before the park; every Gateway
call made under the lock; the terminal poll writes the stale `needs_you` / `terminal_session=True`
back over a cancel or a release).

Last lines of the failing output:

```
E       AssertionError: assert 'needs_you' == 'cancelled'
E         
E         - cancelled
E         + needs_you
E       AssertionError: assert 'needs_you' == 'cancelled'
E         
E         - cancelled
E         + needs_you
E       AssertionError: assert 'needs_you' == 'queued'
E         
E         - queued
E         + needs_you

=========================== short test summary info ============================
FAILED tests/unit/application/test_dependency_park_locked.py::test_a_dependent_cancelled_between_the_read_and_the_park_stays_cancelled[True]
FAILED tests/unit/application/test_dependency_park_locked.py::test_a_dependent_cancelled_between_the_read_and_the_park_stays_cancelled[False]
FAILED tests/unit/application/test_dependency_park_locked.py::test_a_dependent_enqueued_between_the_read_and_the_park_is_not_parked[True]
FAILED tests/unit/application/test_dependency_park_locked.py::test_a_dependent_enqueued_between_the_read_and_the_park_is_not_parked[False]
FAILED tests/unit/application/test_dependency_park_locked.py::test_a_dependent_that_no_longer_lists_the_predecessor_is_not_parked[True]
FAILED tests/unit/application/test_dependency_park_locked.py::test_a_dependent_that_no_longer_lists_the_predecessor_is_not_parked[False]
FAILED tests/unit/application/test_dependency_park_locked.py::test_the_park_is_written_over_a_locked_read_of_the_dependent[True]
FAILED tests/unit/application/test_dependency_park_locked.py::test_the_park_is_written_over_a_locked_read_of_the_dependent[False]
FAILED tests/unit/application/test_spend_reread_lock.py::test_no_gateway_call_is_made_while_the_runs_lock_is_held
FAILED tests/unit/application/test_terminal_poll_stale_run.py::test_a_run_cancelled_during_the_fire_is_not_written_back_by_the_counter
FAILED tests/unit/application/test_terminal_poll_stale_run.py::test_a_run_released_during_the_fire_gets_no_counter_write
11 failed in 0.30s
```
