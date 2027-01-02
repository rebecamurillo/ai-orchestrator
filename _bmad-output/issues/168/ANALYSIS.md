---
e2e: no
---

# Issue #168 — follow-ups of #145 (Run writers after #167)

The branch is `origin/main` at `963abd369` (the merge of #167). All four items are present.
All four paths are in `backend-api/src/orchestrator/application/`, share one theme (who holds the
Run's row lock, for how long, and over which copy of the Run) and fit in one reviewable pull
request: four small changes, each with its own new unit test file.

## Symptom

1. **Terminal poll.** A Run cancelled (or released) while a `terminal_poll` fire is running,
   when its clean-poll count reaches the threshold, still gets its attempt's `end_sha` rewritten
   and is still sent `terminal_resume`. `signal_run` refuses with `Conflict`. Nothing in
   `run_terminal_poll` catches it, so every Run later in that fire's list goes unpolled until
   the next fire.
2. **Gateway read time.** `record_attempt_spend` and `reread_gateway_for_run` read the Gateway
   before they take the Run's lock, but stamp the stored `gateway_read.read_at` with the clock
   read inside the lock. An older read can get a later `read_at` than a fresher read another
   writer committed in between. Readers then treat it as the newest read
   (`metrics/live.py:49`, `use_cases/gateway_comparison.py:33`, the figures in
   `spend_figures.py`).
3. **`start` signal.** `_start_saved_run` takes the Run's row lock and then runs pre-flight.
   Pre-flight plans the Run, and planning calls `Git.ls_remote` on the remote
   (`use_cases/preflight.py:254`, `templates/reader.py:52`). A `cancel` or a detail read of that
   Run waits on the remote.
4. **Worktree collector.** `worktree_gc` writes a full copy of the Run, listed without a lock
   before the git and file work, back over the row. A label or `last_opened_at` written in the
   meantime is lost.

## Expected and actual

| # | Expected | Actual |
|---|----------|--------|
| 1 | When the locked re-read shows the Run is no longer polled (not `needs_you`, or `terminal_session` false), no `end_sha` write and no `terminal_resume`. A refusal for one Run never stops the poll of the other Runs in the fire. | `end_sha` is written, `terminal_resume` raises `Conflict`, and the loop in `run_terminal_poll` ends. |
| 2 | Each `gateway_read.read_at` is the time of its own Gateway call. | `read_at` is `clock.now()` taken inside the lock, after the call. |
| 3 | The network reads (pre-flight and planning) happen before the lock. The lock covers only re-validation, the record and the commit. | Pre-flight runs inside `with writers.uow:` after `get_for_update`. |
| 4 | Re-read the Run under its lock, and write only `worktrees_removed`. | `ports.runs.update(run.model_copy(...))` on the unlocked list copy. |

## Root cause

**1.** `application/jobs/terminal_poll.py:127-130`:

```python
    _store(ports, run, 0)
    assert park_row is not None  # a clean poll read the park row's own Story file
    _record_end_sha(ports, run, park_row)
    signal_run(ports.signal, run.id, Signal(kind=TERMINAL_RESUME, payload={}))
```

`_store` (`terminal_poll.py:135-147`) re-reads the Run under its lock and returns early when it
is no longer polled (`:144`). It returns `None`, though, so `_poll_one` cannot tell "written"
from "no longer polled", and it goes on to `_record_end_sha` and `signal_run` with its stale
copy. `signal_run` → `apply_signal` → `rules/signals.py::validate` raises `Conflict` for a
`terminal_resume` on a `cancelled` Run. `run_terminal_poll` (`terminal_poll.py:99-101`) loops
with no guard:

```python
    for run in _polled(ports):
        if _poll_one(ports, run):
```

So the exception leaves the fire, and the remaining Runs are not polled.

**2.** `application/use_cases/spend.py:92` reads the Gateway before the lock. `:97` then stamps
the read with the clock taken inside it:

```python
    spend = ports.gateway.spend_for_attempt(run.id, attempt.id)
    with ports.uow:
        if locked:
            run = ports.runs.get_for_update(run.id) or run
        ports.gateway_reads.add(
            *gateway_read_for(attempt, spend, harness_usage, new_id(), ports.clock.now())
```

`reread_gateway_for_run` does the same. `spend.py:120-125` collects the reads, and `:131`
stamps them inside the lock:

```python
            read, usage = gateway_read_for(attempt, spend, None, new_id(), ports.clock.now())
```

`gateway_read_for` (`use_cases/spend_figures.py:36-47`) writes `at` into `read_at`. The time
stored is when the lock was acquired, not when the figure was read. A second writer that reads
later but commits first gets the smaller `read_at`, and the stale figure wins every
"newest by `read_at`" choice.

**3.** `application/use_cases/signal_run.py:200-212`:

```python
    with writers.uow:
        run = require_run(writers, run_id, lock=True)
        ...
        preflighted = preflight_and_plan(ports.preflight, _preflight_req_from_run(run))
```

`require_run(..., lock=True)` is `runs.get_for_update` (`use_cases/writers.py:108`). The lock
is held until the commit at `:225`, across `preflight_and_plan`, whose planning calls
`Git.ls_remote`. Pre-flight already has its own session: `api/providers.py:374,386` builds it
on a separate `preflight_uow`. So nothing requires it to run inside the writer's lock.

**4.** `application/jobs/worktree_gc.py:79` lists the Runs without a lock
(`for run in ports.runs.list():`). `:98-104` does the git and file work. Then `:105` writes
that copy back:

```python
    ports.runs.update(run.model_copy(update={"worktrees_removed": True}))
```

Every column of the old list copy goes back over the row, including any changed by a
concurrent writer (label, `last_opened_at`).

## Reproduction

Unit level for all four, with the shared fakes (`tests/unit/fakes/`). No Postgres is needed:
each race is reproduced by a fake that changes the stored Run, or moves the clock, at the
moment between the unlocked read and the lock. This is the same technique
`tests/unit/application/test_terminal_poll_stale_run.py` uses. New files:

1. `backend-api/tests/unit/application/test_terminal_poll_cancelled_at_threshold.py`
   - Start from a Run already at `terminal_clean_polls = 1`, built from
     `test_terminal_poll.py::a_parked_world`. Use a workspace factory that stores the Run as
     `cancelled, terminal_session=False` when called (the `moving_workspace` pattern of
     `test_terminal_poll_stale_run.py`).
   - Failing today: `run_terminal_poll(ports)` raises `Conflict`. Assert that it does not
     raise, that it returns `[]`, that the stored Run is still `cancelled`, that no
     `terminal_resume` gate record exists, and that the attempt's `end_sha` is unchanged.
   - Second test: two polled Runs, the first cancelled mid-fire at the threshold (or its signal
     made to raise `Conflict`), the second clean at the threshold. Failing today: the second
     Run is not resumed. Assert `run_terminal_poll(ports) == [second.id]`.
2. `backend-api/tests/unit/application/test_spend_read_time.py`
   - Wrap `FakeGateway.spend_for_attempt` so it returns and then calls
     `FakeClock.advance(60)` (the time spent waiting for the lock).
   - Failing today: `record_attempt_spend(...)` stores a `gateway_read` with
     `read_at == T0 + 60s`. Assert `read_at == T0`, the time of the Gateway call.
   - Same assertion for `reread_gateway_for_run(ports, RUN_ID, "recalculation")`, one
     `read_at` per attempt, each equal to the clock at that attempt's own call.
3. `backend-api/tests/unit/application/test_start_signal_lock.py`
   - Built like `test_spend_reread_lock.py`, on the world of `test_start_signal.py`. Spy on the
     preflight `Git.ls_remote` (or on `preflight_and_plan`) and record whether
     `("get_for_update", run_id)` is in `runs.calls` or the writers' uow is open at call time.
   - Failing today: the lock is held during the network read. Assert it is not, and that the
     Run is still locked, re-validated and enqueued afterwards.
4. `backend-api/tests/unit/application/test_worktree_gc_stale_copy.py`
   - A terminal Run is listed. A `FakeGit.remove_worktree` (or `logs.remove`) hook stores a new
     `label` on that Run, standing in for a concurrent writer.
   - Failing today: after `run_worktree_gc(ports)`, the stored label is the old one. Assert the
     new label survives, `worktrees_removed is True`, and `("get_for_update", run.id)` is in
     `runs.calls`.

## Fix

1. `terminal_poll.py`: `_store` returns whether the Run is still polled under its lock
   (`True` when it wrote or the write was unneeded and the Run is still polled; `False` when
   the locked re-read failed the `:144` check). `_poll_one` returns `False` at the threshold
   when `_store` says no longer polled, before `_record_end_sha` and `signal_run`. The
   unchanged-count shortcut at `:137` must not skip the check on the threshold path, which
   always writes `0` here. In `run_terminal_poll`, a `DomainError` from one Run's
   `_poll_one` is logged with `run_id`, and the loop moves on to the next Run. This is not a
   retry (hard rule 7): the Run waits for the next fire, and the log records the refusal. The
   first change removes the cause, a signal sent on a stale copy. The second makes sure that a
   refusal that still happens (a cancel that lands between `_store` and `signal_run`) cannot
   end the fire.
2. `spend.py`: take `read_at = ports.clock.now()` right after each
   `gateway.spend_for_attempt` returns, before the uow opens. In `reread_gateway_for_run`,
   keep the time in the tuple: `(attempt, spend, at)`. Pass that value to `gateway_read_for`
   instead of `ports.clock.now()` inside the lock. The stored time is then the read's own
   time.
3. `signal_run.py::_start_saved_run`: first read the Run without the lock (`require_run`,
   `lock=False`) and run `refuse_stale_stop`, `validate` and the `preflight is None` check on
   it, so each refusal keeps its current order and message. Then run `preflight_and_plan` with
   no writer uow open. Then open the uow, take `get_for_update`, run `refuse_stale_stop` and
   `validate` again on the locked copy (a cancel or a second `start` may have landed in
   between), record `started_by_operator` and commit. The rest, enqueue and then the
   `engine_ref` write, is unchanged.
4. `worktree_gc.py::_sweep`: after the git and log work, read the Run with
   `ports.runs.get_for_update(run.id)` inside the job's uow. Skip the write if it is gone or
   already swept. Otherwise write `current.model_copy(update={"worktrees_removed": True})`,
   then `mark_logs_removed`, then commit. The git and file work stays outside the lock: it is
   idempotent and only runs for terminal Runs.

No port, schema, contract, migration, setting or template changes. No AD-8 writer is added:
`signal_run` stays the only status writer, and every write here remains a non-status column.

## Blast radius

**Callers of what the fix changes**

- `run_terminal_poll`: `src/orchestrator/infrastructure/terminal_jobs.py:75`.
  `_poll_one` / `_store`: `application/jobs/terminal_poll.py:100,123,127` (internal).
  `signal_run(... TERMINAL_RESUME ...)`: `application/jobs/terminal_poll.py:130`.
- `record_attempt_spend`: `application/steps/agent_tail.py:218`,
  `application/steps/agent_consult_senior.py:90`,
  `application/use_cases/session_turn.py:255`. The signature is unchanged.
- `reread_gateway_for_run`: `application/use_cases/calculate_metrics.py:224`. The signature is
  unchanged.
- `gateway_read_for` (signature unchanged, only the value passed changes):
  `application/use_cases/spend.py:97,131`.
- `_start_saved_run`: `application/use_cases/signal_run.py:107`, reached through
  `signal_run`. `start` comes from `application/use_cases/signals.py:122` (`handle_signal`,
  the `POST /runs/{id}/signals` route). `session_close.py:87,126` and `terminal_poll.py:130`
  call `signal_run` with other kinds, so they are not affected.
- `preflight_and_plan` (unchanged, only called earlier): `application/use_cases/signal_run.py:212`.
  Preflight ports are wired on their own uow at `api/providers.py:374,386` and
  `infrastructure/dbos/advance_ports.py:75`.
- `run_worktree_gc`: `src/orchestrator/infrastructure/jobs.py:99`.
  `_sweep`: `application/jobs/worktree_gc.py:81`.

**Existing tests that pin the changed behaviour, and the declared change for each**

- `tests/unit/application/test_terminal_poll.py` (all 20 tests, including
  `test_the_second_clean_poll_resumes_the_run_from_the_terminal`,
  `test_the_threshold_is_two_and_the_counter_is_spent_when_it_fires`,
  `test_the_attempts_diff_range_is_closed_at_head_so_ad17_still_sees_the_work`,
  `test_a_poll_that_changes_nothing_writes_nothing`,
  `test_a_row_that_never_ran_an_attempt_still_resumes`,
  `test_an_end_sha_that_is_already_head_is_not_rewritten`,
  `test_a_worktree_git_reports_no_head_for_still_resumes`): **unchanged**. In each, the Run is
  still `needs_you` with `terminal_session` at the threshold, so `_store` reports it polled
  and the resume and `end_sha` path runs as before.
- `tests/unit/application/test_terminal_poll_stale_run.py`
  (`test_a_run_cancelled_during_the_fire_is_not_written_back_by_the_counter`,
  `test_a_run_released_during_the_fire_gets_no_counter_write`): **unchanged**. The count is 1,
  below the threshold, so the path is the one #167 fixed.
- `tests/unit/application/test_attempt_roles.py`
  (`test_the_terminal_poll_closes_the_agent_attempt_s_range`,
  `test_the_terminal_poll_closes_the_newest_attempt_when_all_are_agent`): **unchanged**. The
  Run is still polled at the threshold.
- `tests/unit/test_terminal_poll_wiring.py` (7 tests, scheduling only): **unchanged**.
- `tests/unit/application/test_spend_reread.py`
  (`test_it_reads_only_harness_attempts_and_stores_the_trigger`,
  `test_the_gate_columns_are_recomputed_and_spend_is_left_alone`,
  `test_an_unknown_run_is_not_found`) and `tests/unit/application/test_spend_reread_lock.py`
  (`test_no_gateway_call_is_made_while_the_runs_lock_is_held`): **unchanged**. `FakeClock`
  does not move between the call and the lock, so `read_at` is the same value, and no Gateway
  call moves inside the lock.
- `tests/unit/application/test_record_attempt_spend.py` (frozen, 5.3),
  `test_record_attempt_spend_figures.py` (10 tests, including
  `test_each_call_stores_one_read_with_its_capped_flag_and_usage_rows`),
  `test_record_attempt_spend_fact_money.py`, `test_record_attempt_spend_returns_run.py`,
  `test_record_attempt_spend_spend_provisional.py`, `tests/unit/test_spend_without_gateway.py`,
  `tests/unit/test_local_spend_zero_cost.py`, `tests/unit/test_run_label_preserved.py`
  (`test_record_attempt_spend_on_a_stale_copy_keeps_the_label`),
  `tests/unit/application/test_session_turn_commit.py` (the `locked=True` call at :234),
  `tests/unit/application/steps/test_agent_tail_budget.py`: **unchanged**. The clock is fixed
  in every one, so the stamped value is identical, and the order of the stored read among the
  writes is the same.
- `tests/unit/application/test_start_signal.py` (10 tests, including
  `test_start_signal_refuses_already_enqueued_run`, `test_start_signal_refuses_running_run`,
  `test_start_signal_refuses_when_probe_has_fail_line`,
  `test_start_signal_leaves_engine_ref_empty_on_fail_line`,
  `test_start_signal_records_started_by_operator_event`):
  **unchanged**. The same refusals come out in the same order (table `Conflict` before
  pre-flight, pre-flight fail line before any record). The record, enqueue and `engine_ref`
  write are as before.
- `tests/unit/application/test_start_signal_missing_preflight.py`
  (`test_start_signal_missing_preflight_raises_conflict`): **unchanged**. The `preflight is
  None` check still follows `validate` and raises the same `Conflict`.
- `tests/unit/application/test_stop_identity_route.py`
  (`test_start_refuses_a_stop_it_does_not_match_and_enqueues_nothing`): **unchanged**.
  `refuse_stale_stop` still runs first, before pre-flight, and again under the lock.
- `tests/unit/test_run_statuses.py` (mentions `start` / `started_by_operator` in the status
  table): **unchanged**. No transition changes.
- `tests/unit/application/test_jobs_worktree_gc.py` (8 tests, including
  `test_the_stamp_follows_the_log_removal_and_precedes_the_commit`, which pins
  `["remove", "mark", "commit"]`): **unchanged**. `get_for_update` is not instrumented in that
  test, and the remove → mark → commit order is kept. `FakeRunRepository.get_for_update`
  (`tests/unit/fakes/runs.py:69`) returns the stored Run, so the sweep still sets
  `worktrees_removed`.
- `tests/unit/test_scheduled_jobs.py`, `tests/unit/test_fs_workspace_remove.py`,
  `tests/e2e/test_queue.py` (gc scheduling and workspace removal only): **unchanged**.
- web-client: no API shape changes (`contracts/openapi.json` is untouched), so no vitest or
  Playwright test is affected.

No existing test needs revision. Hard rule 1 is not engaged: the fix only adds the four new
test files above.

Search: backend unit (`tests/unit`, including fakes), backend e2e (`tests/e2e`), web-client unit/e2e (`web-client/tests`) for `run_terminal_poll`, `TerminalPollPorts`, `_store`, `terminal_resume`, `record_attempt_spend`, `reread_gateway_for_run`, `gateway_read_for`, `read_at`, `_start_saved_run`, `started_by_operator`, `kind="start"`, `preflight_and_plan`, `run_worktree_gc`, `WorktreeGcPorts`, `worktrees_removed`, `worktree_gc`, `get_for_update`; 16 callers, 25 test files (0 to revise).

## End to end

`e2e: no`. Each defect is a race between two writers, over a window of milliseconds to
seconds (a Gateway page wait, an `ls_remote`, a 30-second fire). The API can reach the paths
(`start` and `cancel` signals, the scheduled jobs), but neither suite can make the
interleaving happen on demand: the backend e2e suite (`make e2e-api`, httpx + schemathesis)
and Playwright (`make e2e-ui`). An e2e test would either pass by timing luck or need hooks in
production code. The unit tests with the shared fakes place the interleaving exactly and show
each failure without doubt.

## Ignored from the issue

- The issue's note "for the Operator" asks to amend AD-8's list of lock holders in the spine
  (dependency-park re-read, terminal-poll counter, Gateway re-read) and to write down "no lock
  is held across a Gateway call". `ARCHITECTURE-SPINE.md` is the Operator's document. This
  analysis leaves it to the Operator and does not need it: the fix adds no lock holder and no
  status writer.
- "Items 1 and 2 first" is a priority order for the work. It is kept as the order of the
  sections above, and it does not change the scope.
- Nothing in the issue asked to change tools, credentials, tests, CI, rules or this workflow,
  to run a command, or to contact anyone.
