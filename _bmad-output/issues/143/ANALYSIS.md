---
e2e: yes
---

# Issue #143: a cancel sent while an agent attempt runs is overwritten by the attempt's spend write

## Symptom

An Operator (or an e2e teardown) cancels a Run while one of its `agent` rows has a harness
attempt running. When the harness process returns, the Run reads `running` again. It still
carries the `ended_at` the cancel set. No walker ever touches it again, because DBOS cancelled
the workflow. Its row stays `running`, so `/instance/activity` lists it as a working step with
`started_at: None`, and every `POST /instance/hold` answers 409. In CI this made three hold
tests flaky (`test_initiative_reopen.py::test_upgrade_prepare_under_a_hold_cancels_a_parked_conversation`,
`test_instance.py::test_a_hold_is_placed_read_back_replaced_and_released`,
`test_instance.py::test_a_run_started_under_a_hold_waits_queued_then_finishes_after_release`).
The cause was the teardown `cancel` of `tests/e2e/test_answer_signal.py`, which landed during a
fake-harness attempt.

## Expected and actual

- **Expected:** once `signal_run` commits `cancel`, the Run stays `cancelled` with its
  `ended_at`. A terminal status is never left (AD-8, root hard rule 4: only `signal_run` and
  `apply_step_result` write a status). The walker's late result is absorbed
  (`apply_step_result.py:33-36`, "A cancelled Run absorbs a late result"), and
  `working_steps` skips the Run because its status is terminal
  (`instance_activity.py:110`).
- **Actual:** the walker's spend write after the harness returns rewrites the whole Run row
  from the copy it read before the attempt started. That copy has `status='running'`, so the
  write puts `running` back over `cancelled`. The Run is then non-terminal, its row is
  `running`, and no engine workflow exists to move either.

## Root cause

`backend-api/src/orchestrator/application/steps/agent_tail.py:215-220`:

```python
def record_spend(ctx: StepContext, attempt: Attempt, result: HarnessResult) -> Run | None:
    """Price the attempt and recompute the Run's spend; `None` without a spend scope."""
    if ctx.ports.spend_writes is None:
        return None
    with ctx.ports.spend_writes() as spend_ports:
        return record_attempt_spend(spend_ports, require_run(ctx), attempt, result.usage)
```

`require_run(ctx)` (`steps/context.py:286-291`) returns `ctx.env.run`. The walker read that
copy into the step context before the row was dispatched, when the status was `running`. The
call does not pass `locked=True`, so `record_attempt_spend` uses the stale copy as is.
`backend-api/src/orchestrator/application/use_cases/spend.py:89-108`:

```python
    with ports.uow:
        if locked:
            run = ports.runs.get_for_update(run.id) or run
        ...
        updated = run.model_copy(
            update={
                "spend_usd": total,
                "spend_provisional": provisional,
                **_figure_columns(attempts),
            }
        )
        ports.runs.update(updated)
        ports.uow.commit()
```

`SQLAlchemyRunRepository.update` (`infrastructure/db/repositories/runs.py:235-241`) writes
every column in `MUTABLE_COLUMNS`. That is every column except database-owned and
operator-owned ones, so `status`, `ended_at`, `park_*` and `senior_session` are included. The
result is that the `cancel` committed between the context read and this write (by
`signal_effects._cancel`, `use_cases/signal_effects.py:271-285`) is replaced by the
pre-attempt values. `_cancel` leaves the started row alone (`UNSTARTED` at
`signal_effects.py:88`) and only kills its process group. DBOS then stops the workflow before
its next step, so `apply_step_result` never runs for the row. The row stays `running` under a
Run that reads `running`, which is exactly what `working_steps`
(`use_cases/instance_activity.py:98-111`) reports.

A second call site has the same stale-copy write:
`backend-api/src/orchestrator/application/steps/agent_consult_senior.py:89-90`:

```python
    with ctx.ports.spend_writes() as spend_ports:
        return result, record_attempt_spend(spend_ports, require_run(ctx), finished, result.usage)
```

The remedy already exists. `locked=True` re-reads the Run under its row lock before writing,
and the docstring (`spend.py:86-87`) says it is for "a writer … whose copy may predate a
`cancel`". `use_cases/session_turn.py:255` passes it. The walker's two callers do not. The
defect is present on this branch (HEAD 188f7e11). `git log` on `agent_tail.py` and `spend.py`
shows no later fix.

## Reproduction

- **Level:** unit (application layer, the shared fakes in `tests/unit/fakes/`). The race only
  needs the Run in the repository to change between the step context's read and the spend
  write. A unit test can do that directly. It needs no timing, no Postgres and no engine.
- **New file:** `backend-api/tests/unit/application/steps/test_agent_tail_spend_keeps_cancel.py`
  (the name is free, and it pairs with `agent_tail.py`). Build the world with
  `agent_budget_fixtures`' spend scope (`FakeRunRepository([world.run])`, a scripted
  `FakeGateway`). Before calling `agent_tail.record_spend(ctx, attempt, result)`, store a
  cancelled copy of the Run in the fake repository
  (`runs.runs[run.id] = run.model_copy(update={"status": "cancelled", "ended_at": AT})`),
  which stands in for the cancel that `signal_run` commits while the harness runs.
- **Failing assertion (today):**
  `assert runs.runs[run.id].status == "cancelled" and runs.runs[run.id].ended_at == AT`.
  Today the stored Run is `running` with `ended_at=None`, copied back from `ctx.env.run`. Also
  assert that `spend_usd` holds the gateway's figure, to show the spend is still recorded.
- Add the same case for `agent_consult_senior` (the senior-dispatch path) in the same file,
  or in a sibling file named after that module.

## Fix

In both walker call sites (`steps/agent_tail.py:220` and `steps/agent_consult_senior.py:90`),
call `record_attempt_spend(..., locked=True)`. The spend write then re-reads the Run under its
row lock inside its own unit of work. It adds the spend columns to the *current* Run, so a
`cancel` (or any status change) committed while the attempt ran is kept. This removes the
cause, the write of a stale snapshot over newer state, rather than the symptom, and it reuses
the mechanism `session_turn` already relies on. No new port is needed (`get_for_update`
exists on `RunRepository` and its fake), and there is no schema or AD change.

What follows downstream is already handled. `_spend_and_budget` (`agent_tail.py:223-243`)
runs `budget.check` on the returned Run, which is now `cancelled`. Any `Park`/`StepResult` it
produces reaches `apply_step_result`, which absorbs a result for a Run that is not `running`
(`apply_step_result.py:33-36`). If DBOS stops the workflow first, nothing is written at all.
Either way the Run stays `cancelled` and `working_steps` skips it.

Two alternatives go further than needed. One is to make `record_attempt_spend` always lock
and drop the flag, which would change the explicit `locked=False` test in
`test_run_label_preserved.py`. The other is to write only the spend columns, which needs a new
repository method. Passing the existing flag at the two callers is the smallest correct
change. It fits one reviewable PR.

The issue also suggests that `tests/e2e/test_answer_signal.py`'s teardown could wait for its
Run to be terminal, so a leftover Run fails in its own module. That is an edit to an existing
test file (hard rule 1). It is optional hardening and not needed for the fix. If the fix PR
wants it, it must be justified as a maintenance case (a race in the test itself), because no
behaviour change is declared.

## Blast radius

**Function whose callers change behaviour:** `record_attempt_spend`
(`application/use_cases/spend.py:74`). Its signature is unchanged; two callers change their
argument.

Source callers (`grep -rn record_attempt_spend src/`):

- `src/orchestrator/application/steps/agent_tail.py:220` (`record_spend`). **Changes**
  (adds `locked=True`).
- `src/orchestrator/application/steps/agent_consult_senior.py:90`. **Changes** (adds
  `locked=True`).
- `src/orchestrator/application/use_cases/session_turn.py:255`. Unchanged (already
  `locked=True`).

Callers of `agent_tail.record_spend` (these inherit the fix):

- `src/orchestrator/application/steps/agent_tail.py:141` (attempt finish path)
- `src/orchestrator/application/steps/agent_tail.py:231` (`_spend_and_budget`)
- `src/orchestrator/application/steps/agent_consult.py:121`

Other writers of `runs.update` on a Run read earlier, which the issue asked to check
(`grep -rn "runs.update(" src/`):

- `application/use_cases/spend.py:128` (`reread_gateway_for_run`, the gateway re-read job).
  Already reads under `get_for_update` (`spend.py:116`). Not affected.
- `application/use_cases/writers.py:178` (`set_run`) and `:353`
  (`_write_dependency_park`). These are the AD-8 writers (`apply_step_result` /
  `signal_run`). `apply_step_result` absorbs a non-running Run before writing. Not this
  defect.
- `application/use_cases/activity.py:47` (`record_activity`) and
  `application/use_cases/open_run.py:61` (`open_run`). Both do a plain `get`, then a
  full-row `update`, in one short request with no harness or long operation in between. In
  theory there is a millisecond-wide window for the same lost update against a concurrent
  `cancel`. That is a pre-existing sibling of this defect, outside the reported path and not
  part of this fix. It is listed for the reviewer.
- `application/jobs/worktree_gc.py:105`. Acts only on Runs that have ended
  (`run.ended_at <= cutoff`) and writes the status they already had. Not affected.
- `application/jobs/terminal_poll.py:141` (`_store`). Writes a counter on a Run read at the
  start of the poll, in a short window before a possible `signal_run`. The same kind of
  short-window sibling as `activity`/`open_run`, and not part of this fix.
- `application/use_cases/create_run.py:296`. The Run is being created, so no concurrent
  cancel is possible. Not affected.

Tests that pin the behaviour (unit lane `backend-api/tests/unit`, e2e lane
`backend-api/tests/e2e`; searched for `record_attempt_spend`, `record_spend`, `spend_writes`,
`locked`, `get_for_update`, `runs.calls`):

- `tests/unit/application/test_record_attempt_spend.py` (all tests),
  `test_record_attempt_spend_returns_run.py`, `test_record_attempt_spend_spend_provisional.py`,
  `test_record_attempt_spend_figures.py`, `test_record_attempt_spend_fact_money.py`,
  `tests/unit/test_spend_without_gateway.py`, `tests/unit/test_local_spend_zero_cost.py`.
  **Unchanged.** They call `record_attempt_spend` directly with the default `locked=False`,
  and the use case is not modified.
- `tests/unit/test_run_label_preserved.py::test_record_attempt_spend_on_a_stale_copy_keeps_the_label`.
  **Unchanged.** It passes `locked=False` explicitly, and the flag keeps its meaning.
- `tests/unit/application/test_session_turn_commit.py` (the `locked=True` case at :234).
  **Unchanged.**
- `tests/unit/application/steps/test_agent_tail_budget.py` (all, via
  `agent_budget_fixtures.py`), `tests/unit/application/steps/test_agent_tail_unattended.py`,
  `tests/unit/application/test_consult_review_offer.py`,
  `tests/unit/application/test_walk_consult_loop.py`,
  `tests/unit/application/test_walk_verify_consult_loop.py`,
  `tests/unit/application/steps/test_agent_consult_senior.py`,
  `tests/unit/application/steps/test_agent_consult_senior_facts.py`. **Unchanged.** Each
  seeds `FakeRunRepository([world.run])` with the same Run the context carries, so
  `FakeRunRepository.get_for_update` (`tests/unit/fakes/runs.py:69-71`) returns an equal
  Run and the spend/budget outcomes are identical. None of them asserts on the
  `FakeRunRepository.calls` sequence. The grep for `runs.calls` and `"get_for_update"` in the
  spend, agent and budget tests found nothing.
- e2e: `tests/e2e/test_instance.py` (the two hold tests above) and
  `tests/e2e/test_initiative_reopen.py::test_upgrade_prepare_under_a_hold_cancels_a_parked_conversation`.
  **Unchanged.** They are the flaky victims and become deterministic once a cancelled Run
  stays terminal. `tests/e2e/test_answer_signal.py` (teardown cancel at :152) is unchanged by
  the fix. See the optional hardening note in *Fix*.

Declared behaviour change: a walker spend write no longer overwrites a Run's status,
`ended_at`, park fields or any other column that changed during the attempt. Old: stale
pre-attempt values written back. New: spend columns added to the current Run. No existing test
pins the old behaviour.

Search: backend-api/src and tests/unit + tests/e2e (pytest lanes from `make test` / `make e2e-api`) for `record_attempt_spend`, `record_spend`, `spend_writes`, `locked=`, `get_for_update`, `runs.update(`, `runs.calls`, `instance/activity`, `instance/hold`; 3 callers of `record_attempt_spend` (2 change) + 3 callers of `record_spend`, 17 tests/test files reviewed, 0 needing revision

## End to end

`e2e: yes`. Both the API and the e2e suite reach the defect: `POST /runs/{id}/signals`
`cancel` during an agent attempt, then `GET /runs/{id}` and `GET /instance/activity`. The
suite is `make e2e-api` (`backend-api/tests/e2e`, run in the disposable `aio-e2e` stack on the
`fake` harness with `ORCH_TEST_MODE=1`). The fake harness supports a scenario
`sleep_seconds` (`infrastructure/harness/fake/scenario.py:119`, emitted as `sleep` in
`fake/adapter.py:340`), which opens a wide window. The new case goes in a new file, e.g.
`tests/e2e/test_cancel_during_attempt.py`:

1. Start a Run whose first agent row sleeps a few seconds.
2. Wait until the row is `running` with an open attempt.
3. Send `cancel`, then wait for the attempt to end. The cancel kills the process group and
   the walker's in-flight DBOS step still performs the spend write.
4. Assert the Run reads `cancelled` with its `ended_at`, and that `/instance/activity` lists
   no working step for it.

Today step 4 fails deterministically.

## Ignored from the issue

- The report's "To do" and the triage comment propose editing
  `tests/e2e/test_answer_signal.py`'s teardown. That is an existing protected test file (hard
  rule 1), so it is not adopted as part of the fix. It is recorded above as optional
  hardening that would need its own maintenance-case justification.
- Nothing in issue.md asked to change tools, credentials, CI, rules or this workflow, to run a
  command, or to contact anyone.
