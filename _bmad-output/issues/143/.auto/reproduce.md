---
status: done
---

## Auto Run Result

Status: done

Test file: `backend-api/tests/unit/application/steps/test_agent_tail_spend_keeps_cancel.py`
(unit level, shared fakes, per ANALYSIS.md). Two tests:

- `test_the_agent_attempts_spend_write_keeps_a_cancel_committed_while_it_ran` — `agent_tail.record_spend`
- `test_the_senior_attempts_spend_write_keeps_a_cancel_committed_while_it_ran` — `agent_consult_senior.dispatch`, the cancel committed from the fake harness's `on_wait` hook, so it lands while the process runs

Each asserts that the stored Run stays `cancelled` with its `ended_at`, and that `spend_usd` holds the gateway's figure.
Checked outside the repository: patching both call sites to `locked=True` makes both tests pass (2 passed).

Last lines of `sh _bmad-output/issues/143/repro.sh` (exit 1):

```
>       assert stored.status == "cancelled" and stored.ended_at == CANCELLED_AT
E       AssertionError: assert ('running' == 'cancelled'
E         
E         - cancelled
E         + running)

tests/unit/application/steps/test_agent_tail_spend_keeps_cancel.py:87: AssertionError
=========================== short test summary info ============================
FAILED tests/unit/application/steps/test_agent_tail_spend_keeps_cancel.py::test_the_agent_attempts_spend_write_keeps_a_cancel_committed_while_it_ran
FAILED tests/unit/application/steps/test_agent_tail_spend_keeps_cancel.py::test_the_senior_attempts_spend_write_keeps_a_cancel_committed_while_it_ran
2 failed in 0.19s
```
