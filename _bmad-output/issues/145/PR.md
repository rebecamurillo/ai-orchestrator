# fix: Run writers overwrite a concurrent signal or hold the Run lock across Gateway calls (#145)

## Defect

Three writers wrote a Run from a copy that could be out of date, or held the Run's row lock while making network calls:

1. **Dependency park.** Suppose the Operator cancels a queued dependent Run while its predecessor fails, or while the startup dependency sweep runs. The dependent could end up `needs_you` / `park_kind=dependency` instead of `cancelled`. It also got a park record and an announcement.
2. **Gateway re-read.** The metric calculation took the Run's row lock first, then made one LiteLLM Gateway call per harness attempt. The client can wait up to 10 s per page. For that whole time, a `cancel`, a `pause`, an answer or a Run detail read waited on the lock.
3. **Terminal poll counter.** When the poll stored `terminal_clean_polls`, it wrote back the entire Run it had read at the start of the fire. That could put `needs_you` / `terminal_session=True` back over a `cancel` or a `terminal_release` committed in the meantime.

All three were found by reading the code. None was observed in a running stack.

## Root cause

`SQLAlchemyRunRepository.update` writes every column that differs from what its session loaded. After a rollback the session's loaded state is expired. Only `get_for_update` re-reads the row under its lock. So writing a Run copy that was read without the lock can overwrite an Operator transition (AD-8, hard rule 4).

- `backend-api/src/orchestrator/application/use_cases/writers.py:328-356` (before the fix): `_park_dependent` passed on the unlocked `dep` it received from `list_dependents` / `list_by_status("queued")`, and `_write_dependency_park` wrote `needs_you` over it without checking the row again.
- `backend-api/src/orchestrator/application/use_cases/spend.py:118-126` (before the fix): `reread_gateway_for_run` called `get_for_update` and only then called `gateway.spend_for_attempt` for each harness attempt, all inside the same unit of work.
- `backend-api/src/orchestrator/application/jobs/terminal_poll.py:141` (before the fix): `_store` wrote `run.model_copy(update={"terminal_clean_polls": count})` from the copy `_polled` had read, with no lock and no status check.

## Fix

Each write now starts from the row read under its own lock, in the same transaction. No Gateway call is made while the lock is held. All changes are in `application/`. There is no adapter, schema, migration or API change.

- `writers.py`: `resolve_dependent` now passes the blocking predecessor's id to `_park_dependent`. In both `own_uow` modes, `_park_dependent` calls the new `_park_if_still_waiting`, which re-reads the dependent with `runs.get_for_update`. It parks, through the unchanged `_write_dependency_park`, only if the row is still `queued`, still has an empty `engine_ref` and still lists the predecessor. Otherwise it writes nothing: no update, no record, no announcement, and no commit in its own unit of work. Locks are always taken predecessor first, then dependent, and `after_run_ids` is a DAG (AD-12), so this adds no deadlock.
- `spend.py`: `reread_gateway_for_run` reads the Gateway for every harness attempt before it opens the unit of work. It then takes `get_for_update`, raises `NotFound` if the Run is missing, stores the reads with their trigger, recomputes the five gate columns and commits. `spend_usd` is untouched, as before.
- `terminal_poll.py`: `_store` keeps its early return when the count has not changed. Inside the unit of work it re-reads the Run with `get_for_update` and writes only `terminal_clean_polls` over that copy, and only while the Run is still `needs_you` with `terminal_session` true. Otherwise it leaves without writing.

## Tests

- Reproduction (`_bmad-output/issues/145/repro.sh`, unit tests on the shared fakes, three new files):
  - `backend-api/tests/unit/application/test_dependency_park_locked.py`: a dependent that was cancelled, enqueued, or no longer lists the predecessor between the unlocked read and the park is left as stored, with no record and no announcement. The park is written after a `get_for_update` of the dependent. Each case runs with `own_uow` true and false.
  - `backend-api/tests/unit/application/test_spend_reread_lock.py`: no Gateway call happens after `get_for_update` or inside an open unit of work.
  - `backend-api/tests/unit/application/test_terminal_poll_stale_run.py`: a Run cancelled or released mid-fire is not written back by the counter.
  - Before the fix (production files reset to `HEAD`): 11 failed. After the fix: 11 passed.
- No existing test changed, and no behaviour change to an existing test is declared. The test files and `repro.sh` are unchanged since commit `178f0487b`.
- `make lint`: exit 0. `make test`: exit 0. Backend: 16707 passed, 2 skipped, with domain/application branch coverage held. Web-client: 4083 passed. Dashboard: 929 passed.
- No end-to-end case was added. Each race depends on millisecond timing, or on a slow Gateway during the calculation job, so it cannot be produced on demand through the API (ANALYSIS.md, `e2e: no`).

## Not verified

- No command ran the fix against PostgreSQL. The row locking, the absence of a deadlock between a dependency park and a concurrent `cancel`, and SQLAlchemy's behaviour after a rollback were checked by reading the code only.
- In `reread_gateway_for_run`, the Phase 1 repository reads run on the calculation's session before the unit of work opens. SQLAlchemy's autobegin may keep that transaction open, taking no row lock, during the Gateway calls. This was not observed on a live database.
- `make e2e-api`, `make e2e-ui` and `make durability` were not run.
- The items the lead's decision left out of scope were not changed: `record_attempt_spend`'s `locked=False` default, the unlocked counters in `activity.py` and `open_run.py`, the enqueue branch of `resolve_dependent`, and `_poll_one`'s later `signal_run`.
