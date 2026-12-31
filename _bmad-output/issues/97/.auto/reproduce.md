---
status: done
---

## Auto Run Result

Status: done

Test files (unit level, as ANALYSIS.md names; run by `sh _bmad-output/issues/97/repro.sh`):

- `backend-api/tests/unit/application/steps/test_agent_spent_budget.py`: an `agent` row with 0, 0.004 or a negative remainder starts no harness and parks `budget`; a one-cent remainder still dispatches (control, passes).
- `backend-api/tests/unit/application/test_session_sub_cent_refusals.py`: a session start, message and retry with 0.004 left are each refused `no remaining budget`.
- `backend-api/tests/unit/application/test_consult_sub_cent_budget.py`: a consult with 0.004 left starts no senior and fails closed `no remaining budget`.

Not written: ANALYSIS.md item 2 (`test_budget_rule_exhausted.py`). It tests `budget.exhausted`, a function the fix adds. Today it would fail with an AttributeError, not on the defect. The three files above cover the same behaviour at every dispatch site.

Last lines of the failing output:

```
FAILED tests/unit/application/steps/test_agent_spent_budget.py::test_a_spent_budget_starts_no_harness_and_parks_budget[zero-left]
FAILED tests/unit/application/steps/test_agent_spent_budget.py::test_a_spent_budget_starts_no_harness_and_parks_budget[under-a-cent-left]
FAILED tests/unit/application/steps/test_agent_spent_budget.py::test_a_spent_budget_starts_no_harness_and_parks_budget[overspent]
FAILED tests/unit/application/test_session_sub_cent_refusals.py::test_a_session_start_with_under_a_cent_left_is_refused
FAILED tests/unit/application/test_session_sub_cent_refusals.py::test_a_session_message_with_under_a_cent_left_is_refused
FAILED tests/unit/application/test_session_sub_cent_refusals.py::test_a_session_retry_with_under_a_cent_left_is_refused
FAILED tests/unit/application/test_consult_sub_cent_budget.py::test_a_consult_with_under_a_cent_left_dispatches_nothing
7 failed, 1 passed in 0.27s
```

Each failure is the defect's own assertion. Agent rows: `assert world.harness.called("start") == []`, and one `start` was recorded. Sessions: `DID NOT RAISE Conflict`. Consult: `assert world.harness.calls == []`, and a senior `start` was recorded.
