# fix: walker spend write overwrote a cancel committed during an attempt (#143)

## Defect

A Run cancelled while one of its `agent` rows had a harness attempt running went back to
`running` when the harness process returned. It kept the `ended_at` the cancel had set. DBOS had
already cancelled the workflow, so no walker touched it again. Its row stayed `running`, so
`/instance/activity` listed it as a working step with `started_at: None`, and every
`POST /instance/hold` answered 409. In CI this made three hold tests in `test_instance.py` and
`test_initiative_reopen.py` flaky. The trigger was the teardown `cancel` in
`tests/e2e/test_answer_signal.py`, which landed during a fake-harness attempt.

## Root cause

`backend-api/src/orchestrator/application/steps/agent_tail.py:220` (`record_spend`) and
`backend-api/src/orchestrator/application/steps/agent_consult_senior.py:90` passed the step
context's Run copy (`require_run(ctx)`) to `record_attempt_spend` without `locked=True`. The
walker reads that copy before the attempt starts, when the status is `running`.
`record_attempt_spend` (`application/use_cases/spend.py:89-108`) adds the spend columns to the
copy it receives and calls `runs.update`. `SQLAlchemyRunRepository.update` writes every mutable
column, including `status`, `ended_at` and the `park_*` fields. A `cancel` that `signal_run`
committed while the harness ran was therefore replaced by the pre-attempt values. This broke
AD-8: once a status is terminal, no write may leave it.

## Fix

- Both walker call sites now pass `locked=True`. The spend write re-reads the Run under its row
  lock, inside the spend scope's own unit of work, and adds the spend columns to the Run as it
  is stored at that moment. `session_turn` already used this mechanism for the same hazard. No
  new port, schema change or AD change.
- `spend.py`: the docstring of `locked` no longer says the flag is only for writers "outside the
  walk". No code change in that file.
- What follows the write is unchanged. `budget.check` now runs on the current (`cancelled`) Run,
  and `apply_step_result` absorbs any result for a Run that is not `running`
  (`apply_step_result.py:33-36`).

## Tests

- Reproduction (`_bmad-output/issues/143/repro.sh`):
  `backend-api/tests/unit/application/steps/test_agent_tail_spend_keeps_cancel.py`, committed
  in `014ed469`. It has two tests on the shared fakes:
  - The first stores a cancelled copy of the Run before `agent_tail.record_spend` runs.
  - The second cancels from the fake harness's `on_wait` hook during
    `agent_consult_senior.dispatch`.

  Each asserts that the stored Run stays `cancelled` with its `ended_at`, and that `spend_usd`
  holds the gateway's figure. With the production change reverted it fails (2 failed: the
  stored status is `running`). With the change applied it passes (2 passed).
- Existing tests: none changed. ANALYSIS.md reviewed the callers' tests. They seed
  `FakeRunRepository` with the same Run the context carries, so the locked re-read returns an
  equal Run.
- End to end: new `backend-api/tests/e2e/test_cancel_during_attempt.py`. A fake-harness agent
  attempt sleeps (`sleep_seconds: 90`), the test sends `cancel` and waits for the attempt to end.
  Then, for 5 s, it asserts three things: the Run reads `cancelled` with `ended_at` in the
  database, `/runs/{id}/detail` reads `cancelled`, and `/instance/activity` lists no working
  step for the Run.
- `make lint` and `make test` pass.

## Not verified

- The new e2e case has not been run. During the fix Run the disposable `aio-e2e` stack did not
  start on that host: the backend container exited 127, and the image build skipped the harness
  CLIs' npm postinstall scripts. This review did not run `make e2e` either. It needs
  `make e2e` on a working host.
- Whether the three flaky hold tests named in the issue are stable in CI after this change.
- The short-window sibling writers ANALYSIS.md lists (`record_activity`, `open_run`,
  `terminal_poll._store`) do a plain read, then a full-row update. They are not changed here and
  could in theory lose a concurrent `cancel` the same way.
