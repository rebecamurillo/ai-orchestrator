---
status: done
---

## Auto Run Result

Status: done

Test file(s):
- backend-api/tests/unit/application/test_initiative_step_closed_in_earlier_round.py

Failing today (on the defect's assertions):
- `test_a_step_closed_in_an_earlier_round_reads_done_from_the_run_that_closed_it` — asserts
  `intake` reads `done`, `run_id` = round-1 Run, line `closed 2026-11-24 · round 1`, `DON`/`done`.
- `test_a_step_closed_in_an_earlier_round_counts_as_an_item_done` — `totals.items_done == 1`.

Guard cases (pass today and after the fix):
- `test_a_step_the_round_names_still_reads_from_the_round`
- `test_a_round_skip_with_no_earlier_close_still_reads_not_in_this_round`
- `test_a_step_closed_in_the_current_round_reads_closed_without_a_round`

The strip-rule case ANALYSIS.md suggests (`StripFact(closed_round=…)`) is not written: the field
does not exist yet, so it would fail with a TypeError rather than on an assertion; the line
assertion in the use-case test covers that behaviour.

Last lines of `sh _bmad-output/issues/109/repro.sh` (exit 1):

```
E       AssertionError: assert 'skipped' == 'done'
E         - done
E         + skipped
tests/unit/application/test_initiative_step_closed_in_earlier_round.py:82: AssertionError
E       AssertionError: assert (0, 'steps') == (1, 'steps')
E         At index 0 diff: 0 != 1
FAILED tests/unit/application/test_initiative_step_closed_in_earlier_round.py::test_a_step_closed_in_an_earlier_round_reads_done_from_the_run_that_closed_it
FAILED tests/unit/application/test_initiative_step_closed_in_earlier_round.py::test_a_step_closed_in_an_earlier_round_counts_as_an_item_done
2 failed, 3 passed in 0.22s
```
