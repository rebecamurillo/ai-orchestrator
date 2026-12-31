---
status: done
---

## Auto Run Result

Status: done

Test file(s):
- backend-api/tests/unit/test_signal_response_admitted.py
  - test_a_budget_raise_over_a_blocked_agent_row_answers_with_the_reads_admitted_signals
  - test_a_session_end_at_a_blocked_agent_stop_answers_with_the_reads_admitted_signals

Level: unit, at the HTTP router (httpx ASGI, shared fakes and fixtures `a_world`,
`a_session_world`), as ANALYSIS.md § Reproduction names. The e2e case ANALYSIS.md also
mentions needs the running compose stack, so repro.sh does not run it.

`sh _bmad-output/issues/107/repro.sh` exits 1. The last lines of its failing output:

```
>       assert "answer" in posted.json()["admitted_signals"]
E       AssertionError: assert 'answer' in ['skip_step', 'skip_story', 'cancel']
>       assert ended.json()["admitted_signals"] == read.json()["admitted_signals"]
E       AssertionError: assert ['skip_step',...ry', 'cancel'] == ['answer', 's...ic', 'cancel']
E         
E         At index 0 diff: 'skip_step' != 'answer'
E         Right contains 2 more items, first extra item: 'skip_epic'
E         Use -v to get more diff
FAILED tests/unit/test_signal_response_admitted.py::test_a_budget_raise_over_a_blocked_agent_row_answers_with_the_reads_admitted_signals
FAILED tests/unit/test_signal_response_admitted.py::test_a_session_end_at_a_blocked_agent_stop_answers_with_the_reads_admitted_signals
2 failed in 1.37s
```
