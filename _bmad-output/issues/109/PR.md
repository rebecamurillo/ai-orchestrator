# fix: a step closed in an earlier round read `skipped` after a reopen (#109)

## Defect

Once an initiative reached round 2, the initiative page showed a spec conversation step as
`skipped` with the line `not in this round` if an earlier round had closed it (`done`) and the new
round's `round_steps` left it out. Its `run_id`, harness and model pointed at the new round's Run,
which never ran the step. Its files were marked as drafts, and `totals.items_done` did not count
it.

## Root cause

`backend-api/src/orchestrator/application/use_cases/initiative_detail_steps.py:230-239` (base
`7fe57b73`): `_holders` takes the newest Run at the workflow position that has any row the matcher
accepts. The conversation matcher at `:266-270` accepted any conversation row of the step,
whatever the round had done with it. Every Run plans every conversation row, and the conversation
executor writes each row outside the round as `skipped · not in this round`
(`application/steps/conversation.py:74-75`). So the newest Run always won with its skip row, and
the earlier Run's `done` row, the one that closed the step, was dropped. `_row_status` and the
strip rules then worked correctly on the wrong row.

## Fix

- `application/use_cases/initiative_detail_steps.py`: `_holders` now calls the matcher as
  `match(run, row, found_row)`, where `found_row` is the row taken from earlier Runs so far. The
  conversation matcher rejects a row that `rules.conversation.round_skips(row, run.inputs)` puts
  outside its Run's round, but only when the earlier row closed the step (`done`, or a forced
  `skipped`). This is the same predicate the executor uses to write the skip row. If no earlier Run
  closed the step, the round's skip row still stands. The gate matcher is unchanged: every round
  runs its gate.
- `application/rules/initiative_lines.py`: `StripFact` has a new field,
  `closed_round: int | None = None`. `_strip_done` adds ` · round {n}` after the date and before
  the file names.
- `application/use_cases/initiative_detail_lines.py`: `strip_of` sets `closed_round` to the
  holder Run's round when the status is `done`, the entry is not a merge and that round is earlier
  than the initiative's round.

The payload has no new field (`run_id` already names the closing Run), so
`contracts/openapi.json` and the web-client schema are unchanged.

## Tests

- Reproduction:
  `backend-api/tests/unit/application/test_initiative_step_closed_in_earlier_round.py`, run by
  `_bmad-output/issues/109/repro.sh`.
  - Without the production change, 2 of 5 fail: `intake` reads `skipped` instead of `done`, and
    `items_done` is 0 instead of 1.
  - With the fix, all 5 pass. They assert `done`, the round-1 `run_id`, the line
    `closed 2026-11-24 · round 1`, `DON`/`done`, and `items_done == 1`.
  - Three guard cases pass both before and after: a step the round names still reads from the
    round's Run; a round skip with no earlier close still reads `skipped · not in this round`; a
    step closed in the current round reads `closed <date>` with no round suffix.
- New strip-rule test: `backend-api/tests/unit/application/rules/test_initiative_lines_closed_round.py`
  checks the line with `closed_round` set (with and without file names), set to `None`, and left
  at its default.
- New end-to-end case: `backend-api/tests/e2e/test_initiative_step_closed_in_earlier_round.py`,
  on a fixture hub the module owns. It closes `intake`, parks on `product`, reopens `product` and
  waits for round 2 to park. It then asserts that the Run detail's `intake` row is `skipped`, and
  that the initiative detail's `intake` is `done`, carries the round-1 `run_id` and has
  ` · round 1` in its line.
- Existing tests changed: none.
- `make lint` passes. `make test` passes: 16363 backend passed, 2 skipped, domain and application
  coverage 100 %; web-client 4068 passed; dashboard 929 passed.

## Not verified

- The end-to-end case has not run against a live stack. It collects (1 test), but `make e2e` did
  not reach the tests in this sandbox because the disposable `aio-e2e` backend container exited
  at start-up.
- No web-client or Playwright run checked how the page renders the new line.
- The ` · round n` suffix appears on every `done` step whose holder Run is from an earlier round
  than the initiative's, not only on steps a later round skipped. That includes gates and steps
  at other workflow positions. No test covers that wider case.
