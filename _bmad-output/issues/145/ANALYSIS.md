---
e2e: no
---

# Analysis — issue #145: Run writers that can overwrite a concurrent signal or hold the Run's lock across Gateway calls

Branch `fix/145-run-writers-concurrent-signal` at `f5b618627`. `origin/main` is at `08001fc20`, and the
only change between the two under `backend-api/src/orchestrator/application/` is in
`steps/git_merge.py`, which does not touch these paths. The lead's decision comment on the issue
(2027-01-01) sets the expected behaviour: slow reads first, then the Run's row lock, then the write,
and nothing is written to a Run whose status has moved on. That is the pattern `a70a60a7f` (#143/#144)
applied to `record_attempt_spend`. It restores AD-8 (hard rule 4) and adds no new behaviour, so this is
a defect, not a feature request.

## Symptom

Three writers write a Run from a copy that can be stale, or hold the Run's row lock across network
calls:

1. **Dependency park.** A queued dependent Run that the Operator cancels while its predecessor fails
   (or while the startup sweep runs) can end up `needs_you` / `park_kind=dependency` instead of
   `cancelled`.
2. **Gateway re-read.** `reread_gateway_for_run` locks the Run and then makes one Gateway call per
   harness attempt. The client can wait 10 s per phase and per page. For that whole time, a `cancel`,
   a `pause`, an answer, or opening the Run's detail (`last_opened_at`) waits on the lock.
3. **Terminal poll counter.** `terminal_poll._store` writes the Run copy it read at the start of the
   fire. If that copy is stale (the same session was rolled back earlier in the fire), it can write
   `needs_you` / `terminal_session=True` back over a `cancel` or a `terminal_release`.

All three come from reading the code; none was reproduced in a running stack. The window is
milliseconds for (1) and (3) and seconds per attempt for (2).

## Expected and actual

| # | Expected (lead's decision, 2027-01-01) | Actual on this branch |
|---|---|---|
| 1 | Re-read the dependent with `runs.get_for_update`. Park only if it is still `queued`, still has an empty `engine_ref`, and still lists the predecessor. Otherwise write nothing: no update, no record, no announcement. | Writes `needs_you` over the unlocked copy from `list_dependents` / `list_by_status("queued")` without checking again. |
| 2 | Phase 1: read the Gateway for every harness attempt, with no lock held. Phase 2: open the unit of work and take `get_for_update`. Phase 3: add the reads, recompute the five gate columns and write. `spend_usd` stays as it is. A missing Run is still `NotFound`. | `get_for_update` first, then the Gateway calls, all inside the unit of work. |
| 3 | Write only `terminal_clean_polls`, over a `get_for_update` read inside the unit of work, and only while that read is still `needs_you` with `terminal_session` true. | Writes `run.model_copy(update={"terminal_clean_polls": count})` over the copy read at the start of the fire. |

## Root cause

Why a stale copy is dangerous: `SQLAlchemyRunRepository.update` sets every column, and SQLAlchemy
sends the columns that differ from what the session loaded. Sessions are created with
`expire_on_commit=False` (`backend-api/src/orchestrator/infrastructure/db/session.py:16`). A
`SessionUnitOfWork` that exits without committing calls `self._session.rollback()`
(`backend-api/src/orchestrator/infrastructure/db/writers.py:80-84`), and that expires what the session
had loaded. Only `get_for_update` re-reads with `populate_existing`
(`infrastructure/db/repositories/runs.py:223-233`).

### 1. `_write_dependency_park` writes the copy it was handed

`backend-api/src/orchestrator/application/use_cases/writers.py:328-356`:

```python
def _park_dependent(ports: WriterPorts, dep: Run, reason: str, *, own_uow: bool) -> None:
    if not own_uow:
        _write_dependency_park(ports, dep, reason)
        return
    with ports.uow:
        _write_dependency_park(ports, dep, reason)
        ports.uow.commit()

def _write_dependency_park(ports: WriterPorts, dep: Run, reason: str) -> None:
    parked = dep.model_copy(update={"status": "needs_you", "park_kind": "dependency", ...
                                    "park_seq": dep.park_seq + 1})
    ports.runs.update(parked)                                   # writers.py:353
```

- `dep` comes unlocked from `ports.runs.list_dependents(run.id)` (`writers.py:368`, defined at
  `infrastructure/db/repositories/runs.py:273-287`) or from `ports.runs.list_by_status("queued")`
  (`application/use_cases/dependency_sweep.py:35`).
- `_park_dependent` (`writers.py:328`) is the first line that should re-read under the lock. It passes
  the unlocked `dep` straight through, and `writers.py:353` writes it.
- The race: a concurrent `cancel` on the dependent commits `cancelled`. The park's session still
  holds `status=queued` for that row, so `needs_you` differs and is sent, overwriting `cancelled`. The
  gate record and the announcement follow. Under the fake repository, which replaces the whole entity,
  the overwrite always happens.

### 2. `reread_gateway_for_run` calls the Gateway inside the lock

`backend-api/src/orchestrator/application/use_cases/spend.py:118-126`:

```python
    with ports.uow:
        run = ports.runs.get_for_update(run_id)                 # spend.py:119 — lock taken
        ...
        for row in ports.steps.list_for_run(run_id):
            for attempt in ports.attempts.list_for_row(row.id):
                ...
                spend = ports.gateway.spend_for_attempt(run_id, attempt.id)   # spend.py:126
```

- `spend.py:119` takes the row lock before the loop, so every `spend_for_attempt` call at
  `spend.py:126` runs while the lock is held, and the lock lasts until `commit` at `spend.py:132`.
- `record_attempt_spend` already reads before it locks (`spend.py:90-96`).
- The caller is `application/use_cases/calculate_metrics.py:224`, the metric-calculation job at Run
  end or at recalculation.

### 3. `terminal_poll._store` writes the Run read at the start of the fire

`backend-api/src/orchestrator/application/jobs/terminal_poll.py:114` and `:135-142`:

```python
    return [run for run in writers.runs.list_by_status("needs_you") if run.terminal_session]   # :114
...
def _store(ports: TerminalPollPorts, run: Run, count: int) -> None:
    if run.terminal_clean_polls == count:
        return
    writers = ports.signal.writers
    with writers.uow:
        writers.runs.update(run.model_copy(update={"terminal_clean_polls": count}))            # :141
        writers.uow.commit()
```

- `terminal_poll.py:141` writes every field of the copy from `_polled`, with no lock and no status
  check.
- After a rollback in the same session (another Run's `signal_run` refused earlier in the same fire,
  through `infrastructure/db/writers.py:80-84`), the loaded row is expired. SQLAlchemy then sends the
  stale `status=needs_you` / `terminal_session=True` over a `cancel` or `terminal_release` committed
  in the meantime.
- Under the fake repository, the whole stale entity is written back whenever the stored Run changed
  between `_polled` and `_store`.

## Reproduction

Level: **unit**, using the shared fakes (`FakeRunRepository`, `FakeUnitOfWork`, `FakeGateway`,
`FakeWorkspace`, `FakeGit`). No new doubles. One new test file per writer, so no protected test file
is edited.

1. **`backend-api/tests/unit/application/test_dependency_park_locked.py`**
   - Setup: build a failed predecessor and a queued dependent with `after_run_ids=(pred.id,)`
     (`test_dependency_resolution.py`'s `a_run` / `make_ports`, or `writer_fixtures.a_world`). Take
     `stale = ports.runs.get(dep.id)`, then set the stored copy to `cancelled`
     (`ports.runs.runs[dep.id] = stale.model_copy(update={"status": "cancelled"})`). Call
     `resolve_dependent(ports, None, stale)` in both modes: `own_uow=True`, and `own_uow=False`
     inside `with ports.uow`.
   - Fails today: `assert ports.runs.get(dep.id).status == "cancelled"`. It is currently
     `needs_you`.
   - Also assert `ports.records.list_for_run(dep.id) == []` and that no announcer event was sent.
   - Add sibling cases for a stored dependent whose `engine_ref` is no longer empty, and one whose
     `after_run_ids` no longer lists the predecessor. Each must stay untouched.
   - Add a positive case asserting `("get_for_update", dep.id)` precedes `("update", dep.id)` in
     `ports.runs.calls`.

2. **`backend-api/tests/unit/application/test_spend_reread_lock.py`**
   - Setup: build the fixed Run with `build_fixed_run()`, as `test_spend_reread.py::ports_of` does.
     Wrap `FakeGateway.spend_for_attempt` with `monkeypatch` so each call records whether
     `("get_for_update", RUN_ID)` is already in `ports.runs.calls` and whether the
     `FakeUnitOfWork` has been entered (`"enter" in uow.calls`).
   - Fails today: `assert not any(locked_during_gateway_calls)`. Every one of the 11 calls currently
     happens after `get_for_update`.
   - Keep `NotFound` for an unknown id: either do the Phase 1 list first (finding no attempts), or
     check existence before locking. The existing test covers this.

3. **`backend-api/tests/unit/application/test_terminal_poll_stale_run.py`**
   - Setup: use `test_terminal_poll.a_parked_world()` (clean_polls=0). Build `TerminalPollPorts`
     whose `workspace` factory first replaces the stored Run with
     `status="cancelled", terminal_session=False` (a cancel landing mid-fire), then returns the
     `FakeWorkspace` holding the done Story file. The first clean poll then reaches `_store(run, 1)`.
   - Fails today: `assert world.stored_run().status == "cancelled"` and
     `assert world.stored_run().terminal_session is False`. Both are currently restored to
     `needs_you` / `True` from the stale copy.
   - Add a sibling case for `terminal_release` (still `needs_you`, with `terminal_session=False`):
     `terminal_clean_polls` is not written.

## Fix

All three changes are in `application/`, with no adapter, schema, migration, or API change.

1. **`application/use_cases/writers.py`**
   - `resolve_dependent` passes the blocking predecessor id to `_park_dependent`.
   - In both `own_uow` branches, `_park_dependent` re-reads
     `current = ports.runs.get_for_update(dep.id)` and returns without writing unless `current` is
     not None, `current.status == "queued"`, `not current.engine_ref`, and
     `pred_id in current.after_run_ids`.
   - It then calls `_write_dependency_park(ports, current, reason)`.
   - `_write_dependency_park` keeps its name, its signature, and the only `park_seq` increment.
     `test_park_record_invariant.py` calls it directly and scans for it by name.
   - Lock order: on the `own_uow=False` path, the predecessor's terminal writer already holds the
     predecessor's lock, and this adds the dependent's. Locks are always taken from predecessor to
     dependent, and `after_run_ids` is a DAG (AD-12), so this cannot deadlock against a `cancel` on
     the dependent, which only cascades further down.
2. **`application/use_cases/spend.py::reread_gateway_for_run`**
   - Phase 1, with no unit of work open: list the harness attempts through `steps.list_for_run` /
     `attempts.list_for_row` and call `gateway.spend_for_attempt` for each.
   - Phase 2: `with ports.uow`, take `get_for_update`, and raise `NotFound` if the Run is missing.
   - Phase 3: add the gateway reads with the trigger, compute `_figure_columns`, update, and commit.
   - The columns written and the untouched `spend_usd` stay as they are today.
3. **`application/jobs/terminal_poll.py::_store`**
   - Keep the early return when nothing changed. Inside `with writers.uow`, re-read with
     `current = writers.runs.get_for_update(run.id)`.
   - Write `current.model_copy(update={"terminal_clean_polls": count})` only when
     `current is not None and current.status == "needs_you" and current.terminal_session`.
     Otherwise exit the unit of work without a write.

This removes the cause rather than the symptom: each write now starts from a row read under that
row's lock in the same transaction. Nothing the Operator committed before the lock can be overwritten,
and no network call runs while the lock is held.

Out of scope, per the decision:
- removing `locked=False` from `record_attempt_spend`;
- the unlocked counters in `activity.py` and `open_run.py`;
- the enqueue branch of `resolve_dependent`;
- `_poll_one`'s later `signal_run`, which takes its own lock and refuses a Run that moved on.

## Blast radius

### Callers of what the fix changes

- `_write_dependency_park` (signature unchanged):
  - `application/use_cases/writers.py:331`
  - `application/use_cases/writers.py:334`
  - `tests/unit/application/test_park_record_invariant.py:89` (test)
- `_park_dependent` (gains a predecessor-id argument): `application/use_cases/writers.py:315`
- `resolve_dependent` (public signature unchanged):
  - `application/use_cases/writers.py:369`
  - `application/use_cases/writers_enqueue.py:59` (enqueue branch only, untouched)
  - `application/use_cases/dependency_sweep.py:37`
- `park_dependents` (unchanged, but reaches the new lock):
  - `application/use_cases/signal_apply.py:150`
  - `application/use_cases/apply_step_result.py:164`
  - `application/use_cases/walk.py:322`
- `sweep_dependency_waiting` (unchanged): `infrastructure/dbos/startup.py:345`
- `reread_gateway_for_run` (signature unchanged): `application/use_cases/calculate_metrics.py:224`
- `_store` (terminal_poll, signature unchanged):
  - `application/jobs/terminal_poll.py:123`
  - `application/jobs/terminal_poll.py:127`
- `run_terminal_poll` (unchanged): `infrastructure/terminal_jobs.py:75`

(All source paths are under `backend-api/src/orchestrator/`; test paths are under `backend-api/`.)

### Existing tests that pin this behaviour

**Dependency park**

- `tests/unit/application/test_dependency_resolution.py`: all `testpark_dependents_*` tests (lines
  83–187) and all `test_resolve_dependent_*` tests (lines 327–425).
  - Unchanged. The stored dependent is still `queued`, lists the predecessor, and has an empty
    `engine_ref`, so the locked re-read parks exactly as before.
  - `test_resolve_dependent_writes_the_park_in_the_callers_uow_when_asked` asserts
    `uow.calls == ["enter"]` and `test_resolve_dependent_opens_its_own_uow_for_a_park_by_default`
    asserts `["enter", "commit", "exit"]`. `get_for_update` is a repository call, not a unit-of-work
    call, so both still pass.
- `tests/unit/application/test_dependency_startup_sweep.py`: every test (lines 80–288), including
  idempotence. Unchanged, for the same reason.
- `tests/unit/application/test_apply_step_result_dependencies.py`: unchanged. The parks and enqueues
  happen on stored, still-waiting dependents.
- `tests/unit/application/test_stop_identity.py::test_a_dependency_park_is_a_new_stop`: unchanged.
  The park is written from the locked copy, whose `park_seq` is the same.
- `tests/unit/application/test_announce.py::test_a_dependency_park_from_queued_is_announced`:
  unchanged. `after_run_ids=(pred_id,)` with a missing predecessor still parks, and the announcer
  receives `(current, parked)`.
- `tests/unit/application/test_park_record_invariant.py`:
  - `test_the_dependency_park_raises_park_seq_by_one_with_one_park_record` calls
    `_write_dependency_park` directly with a stored Run whose `after_run_ids` is empty. It stays
    unchanged only because the guard lives in `_park_dependent`, not in `_write_dependency_park`.
  - `test_only_the_three_park_writers_raise_park_seq_or_write_a_park_record` stays unchanged as long
    as the `park_seq` increment stays inside `_write_dependency_park`.
- `tests/unit/application/test_interactive_lane.py` (`sweep_dependency_waiting`, enqueue path):
  unchanged.

**Gateway re-read**

- `tests/unit/application/test_spend_reread.py`:
  - `test_it_reads_only_harness_attempts_and_stores_the_trigger`: 11 calls, triggers stored,
    committed.
  - `test_the_gate_columns_are_recomputed_and_spend_is_left_alone`
  - `test_an_unknown_run_is_not_found`
  - All unchanged. The same reads, columns and `NotFound` happen in a different order. For an unknown
    id, Phase 1 lists no attempts and Phase 2 raises.
- `tests/unit/test_dbos_calculation.py`: reaches `calculate_metrics` with the sweep monkeypatched.
  Unchanged, because `reread_gateway_for_run`'s signature and result are the same.

**Terminal poll counter**

- `tests/unit/application/test_terminal_poll.py`: all tests (lines 107–378), including
  `test_the_first_clean_poll_counts_and_sends_nothing`,
  `test_the_threshold_is_two_and_the_counter_is_spent_when_it_fires`, and
  `test_a_poll_that_changes_nothing_writes_nothing` (which asserts no `("update", run.id)`).
  - Unchanged. The stored Run is still `needs_you` with `terminal_session=True`, so the locked write
    happens as before, and the early return for an unchanged count is kept.
- `tests/unit/application/test_attempt_roles.py::test_the_terminal_poll_closes_the_*` (lines
  437–447): unchanged. `_record_end_sha` and `signal_run` are untouched.
- `tests/unit/test_terminal_poll_wiring.py`, `tests/unit/test_dbos_schedule_context.py`: wiring only,
  unchanged.

**End to end**

- `tests/e2e/` has no case that races a cancel against a dependency park, a slow Gateway, or a poll
  fire. Nothing there pins these writers, skipped, fixme and xfail cases included.

### Declared behaviour changes

No existing test changes. The only behaviour that changes is in the new files:

- A dependent that is no longer waiting gets no park. Old: overwritten. New: left as stored. This is
  the lead's decision of 2027-01-01 on #145.
- No Gateway call runs under the Run's lock. Old: every call. New: none.
- A Run that moved on is not written by `_store`. Old: stale copy written. New: no write.

Search: backend-api `tests/unit` (pytest, all files), `tests/e2e` (pytest and schemathesis), and
`src/orchestrator` for `_write_dependency_park`, `_park_dependent`, `resolve_dependent`,
`park_dependents`, `sweep_dependency_waiting`, `reread_gateway_for_run`, `run_terminal_poll`,
`terminal_poll`, `_store(`, `get_for_update`, `spend_for_attempt`, `list_dependents`; 15 callers,
69 tests.

## End to end

**e2e: no.**
- The repository has an end-to-end suite (`make e2e-api`, `backend-api/tests/e2e/`), and `cancel`
  and the metric calculation are reachable through the API. But none of these three defects can be
  produced on demand through it:
  - (1) needs a `cancel` on a dependent to land within the milliseconds of its predecessor's terminal
    transaction or of the startup-only sweep;
  - (2) needs a slow or unreachable LiteLLM Gateway while the calculation job runs;
  - (3) needs a rollback of the poll's own session in the same 30-second fire in which the Operator
    cancels.
- An e2e case would pass or fail by timing alone. The decision names the unit tests as the required
  proof.
- The optional e2e case it mentions ("cancel during an agent attempt", with the fake harness's
  `sleep_seconds`) covers #144's `record_attempt_spend` race, which is already fixed. It exercises none
  of the three writers changed here. If the fix PR adds it, the PR should state that.

## Ignored from the issue

- The decision comment's "Ready for `issue-bugfix`" hands off to the next workflow. It is not an
  instruction for this analysis.
- Nothing in `issue.md` asked to change tools, credentials, tests, CI, rules or this workflow, to run
  a command, or to contact anyone.
- The listed out-of-scope items were deliberately left out of this analysis:
  - removing `locked=False`;
  - the `activity.py` / `open_run.py` counters;
  - the enqueue branch of `resolve_dependent`.
