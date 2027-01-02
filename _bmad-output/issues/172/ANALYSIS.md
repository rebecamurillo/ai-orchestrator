---
e2e: no
---

# Issue #172: analysis

Two defects, both in backend-api `application/`, both left behind by #168 (merged in #171, `d35666870`). Both are still on this branch, which is `c3e87227b` (origin/main). Neither is fixed: the only later commits on the two files are #168's own (`git log -- backend-api/src/orchestrator/application/jobs/terminal_poll.py backend-api/src/orchestrator/application/use_cases/spend.py`, newest first: `d35666870`, `384390faf`, `a70a60a7f`).

## Symptom

1. **Terminal poll:** a Run cancelled (or released) just after the threshold poll commits its counter still has its parked attempt's `end_sha` written. The `terminal_resume` that follows is refused, which is correct, but the attempt row has been changed on a Run that was already `cancelled`.
2. **Gateway read time:** each `gateway_read` is stamped with the time its Gateway call *starts*. Take two reads of the same attempt that overlap: the one that started first and returned last holds the fresher figure but the older `read_at`. It therefore sorts as older (`ORDER BY read_at DESC, id DESC`, `infrastructure/db/repositories/facts.py:176`), and `figures_of` (`application/use_cases/spend_figures.py`, "newest settled read") picks the staler figure.

## Expected and actual

| | Expected | Actual |
| --- | --- | --- |
| 1 | HEAD is read before the locked unit of work. `end_sha` is written inside `_store`'s locked unit of work, in the same commit as the counter, and only while the Run is still `needs_you` with a terminal session. A cancel that lands before the lock means nothing is written. A cancel that lands after the commit is refused by `signal_run`. | `_store` commits and releases the lock. After that, `_record_end_sha` reads `git.head_sha` and writes `end_sha` in a separate unit of work, with no row lock and no status check. |
| 2 | `read_at` (and the UUIDv7 id that breaks ties) is taken right after `gateway.spend_for_attempt` returns. | `read_at` is taken just before the call. The id is minted later, inside the Run's lock. |

## Root cause

**1. `backend-api/src/orchestrator/application/jobs/terminal_poll.py:133-136`**

```python
    if not _store(ports, run, 0):
        return False
    assert park_row is not None  # a clean poll read the park row's own Story file
    _record_end_sha(ports, run, park_row)
```

`_store` (`:142-153`) holds the row lock only inside its own `with writers.uow:` and releases it at commit. `_record_end_sha` (`:197-213`) then does this:

```python
    attempt = writers.attempts.get_latest_agent(park_row.id)
    ...
    head = ports.git.head_sha(Path(run.worktree_path))
    ...
    with writers.uow:
        writers.attempts.update(attempt.model_copy(update={"end_sha": head}))
        writers.uow.commit()
```

This second unit of work never calls `runs.get_for_update` and never checks `status` or `terminal_session`. A `cancel` or `terminal_release` committed between line 133's commit and line 211 is invisible to it, so `end_sha` is written anyway. `signal_run` on line 137 then refuses the resume (`DomainError`, logged at `:104-106`), but the write has already been made. The first wrong line is `:136`: the write runs outside the locked, status-checked unit of work that `_store` opened.

**2. `backend-api/src/orchestrator/application/use_cases/spend.py:94-95` and `:145-146`**

```python
    read_at = ports.clock.now()
    spend = ports.gateway.spend_for_attempt(run.id, attempt.id)
```

```python
    read_at = ports.clock.now()
    return attempt, ports.gateway.spend_for_attempt(run_id, attempt.id), read_at
```

The clock is read *before* the call. The Gateway client can wait up to 10 s per page (the comment at `:91-92`), so the stamp can trail the figure it labels by that long. Two overlapping reads A (starts t0, returns t2) and B (starts t1, returns t1'), with t0 < t1 < t1' < t2, store `read_at` t0 for A and t1 for B. B sorts newest even though A's figure was read later. The tie-break id is minted at `:99` and `:132` (`new_id()` inside `with ports.uow:`), so reads stamped in the same tick are ordered by who took the lock first, not by who returned first.

## Reproduction

Lowest level: **unit** (pytest, shared fakes, no Postgres). Both windows are interleavings that only a fake can place deterministically.

- **New file `backend-api/tests/unit/application/test_terminal_poll_end_sha_under_lock.py`**
  - `a_parked_world(clean_polls=1)` with a clean `FakeWorkspace`. Wrap `FakeUnitOfWork.commit` (or `FakeRunRepository.update`) so that right after the counter write commits, the stored Run is replaced with `status="cancelled", terminal_session=False`. That is a cancel landing between `_store` and `_record_end_sha`.
  - Failing assertion today: `assert [a.end_sha for a in world.attempts_of(BUILD)] == [None]`. It is `[HEAD]` today. Also assert `resumed == []` and `"terminal_resume" not in world.events()`.
  - Second test: HEAD read before the lock. Cancel inside `FakeGit.head_sha`, assert `end_sha` stays `None` and no counter write is made. Today the counter is written first (`terminal_clean_polls` update recorded), so the injection lands after `_store`.
  - Third test: `end_sha` and the counter in one commit. Count `FakeUnitOfWork` commits on the threshold path before `signal_run`: 1 expected, 2 today.
  - Because of the `DomainError` coverage shift described under Blast radius, this file should also hold a test where the cancel lands *after* the locked commit (injected at the commit), proving that `signal_run`'s refusal of one Run does not stop the next Run in the fire.
- **New file `backend-api/tests/unit/application/test_spend_read_time_after_call.py`**
  - A `FakeGateway` whose `spend_for_attempt` advances the `FakeClock` by N seconds *before* returning (a slow call). Record the clock at return.
  - Failing assertion today, `record_attempt_spend`: `assert [r.read_at for r, _ in reads.reads] == [T0 + N]`. Today it is `[T0]`.
  - Failing assertion today, `reread_gateway_for_run`: each stored `read_at` equals that call's own return time. Today it equals its start time.
  - Overlap case: two reads of one attempt where the first-started returns later. Its read must be listed newest by `FakeGatewayReadRepository.list_for_attempt` and chosen by `figures_of`.

## Fix

1. `terminal_poll.py`: on the threshold path of `_poll_one`, read the latest agent attempt of `park_row` and `git.head_sha(worktree)` **before** the locked unit of work. Pass them into `_store`, which, inside its existing `get_for_update` and status check, writes the counter and (when there is an attempt, HEAD is not `None` and HEAD differs from its `end_sha`) the attempt's `end_sha`, then commits once. `_record_end_sha` is removed, or reduced to a pure helper that computes the updated attempt. The "silent when no attempt / no HEAD" and "not rewritten when equal" rules stay. This removes the cause: the write now sits under the same lock and status check that already guard the counter, so no cancel can fall between them. No git I/O happens while the lock is held. Update the module docstring's "two writes" paragraph and `TerminalPollPorts`' docstring ("around each of its own two writes") to match.
2. `spend.py`: in `record_attempt_spend` and `_timed_read`, call `ports.gateway.spend_for_attempt(...)` first, then `read_at = ports.clock.now()` and `read_id = new_id()`. Carry `read_id` with the read into the locked block and pass it to `gateway_read_for` instead of calling `new_id()` at `:99` and `:132`. The stamp then labels the moment the figure was known, and same-tick ties follow return order, not lock order. The comment at `:93` is reworded to say "when the call returned".

Both fixes fit one small pull request. No port, schema, migration, route or AGENTS.md rule changes.

## Blast radius

**Callers of what the fix changes**

- `terminal_poll._store` (private; signature gains the `end_sha` write):
  - `backend-api/src/orchestrator/application/jobs/terminal_poll.py:129`
  - `backend-api/src/orchestrator/application/jobs/terminal_poll.py:133`
  - The other `_store` hits, `application/use_cases/packages.py:213` and `application/analysis/run_analysis.py:166`, are unrelated functions with the same name.
- `terminal_poll._record_end_sha`: `terminal_poll.py:136` only.
- `run_terminal_poll` (unchanged signature): `backend-api/src/orchestrator/infrastructure/terminal_jobs.py:75`.
- `spend._timed_read`: `backend-api/src/orchestrator/application/use_cases/spend.py:122`.
- `record_attempt_spend` (unchanged signature; only the stamp's timing changes):
  - `application/use_cases/session_turn.py:257`
  - `application/steps/agent_consult_senior.py:90`
  - `application/steps/agent_tail.py:220`
- `reread_gateway_for_run` (unchanged signature): `application/use_cases/calculate_metrics.py:224`.
- `gateway_read_for` (unchanged signature; callers now pass an id minted earlier): `spend.py:99` and `spend.py:132`.

**Existing tests that pin the changed behaviour, with the declared change**

- `tests/unit/application/test_spend_read_time.py`
  - `test_record_attempt_spend_stamps_the_read_with_the_time_of_the_gateway_call`
  - `test_reread_gateway_for_run_stamps_each_read_with_the_time_of_its_own_call`
  - Old behaviour: `read_at` is the clock *before* the call. The fake records the clock and then advances it inside the call, so the stored stamp must equal the pre-advance time (`[T0]`).
  - New behaviour: `read_at` is the clock after the call returns. With the current fake it would read `T0 + 60`, so both tests **fail and must be revised** under issue #172 (2027-01-02), which declares this behaviour change. Move the clock advance *before* the fake records its return time, so the test asserts "the time at return" and the later lock wait is still simulated by a second advance after the return. Cite #172 in the file's docstring. This is hard rule 1 case (b). The AD-17 park will bring the diff to the Operator.
- `tests/unit/application/test_terminal_poll_cancelled_at_threshold.py::test_a_refusal_for_one_run_does_not_stop_the_poll_of_the_next_run_in_the_fire`
  - Old behaviour: a cancel injected inside `FakeGit.head_sha` lands *after* `_store`, so `signal_run` raises `DomainError` and the except branch at `terminal_poll.py:104-106` runs.
  - New behaviour: `head_sha` is read before `_store`, so the same injection is caught by `_store`'s status check and no `DomainError` is raised.
  - The assertions (`resumed == [second.run.id]`, first `cancelled`, second `running`) **still pass unchanged**. But the in-test comment ("the refusal comes from `signal_run` itself") becomes false, and this test is today the only cover of the `except DomainError` branch, so the 100 % branch-coverage gate on `orchestrator.application` would fail.
  - Required: the new test file adds a test that injects the cancel after the locked commit (see Reproduction). The stale comment may be corrected in the same commit, citing #172.
- `tests/unit/application/test_terminal_poll_cancelled_at_threshold.py::test_a_run_cancelled_mid_fire_at_the_threshold_is_neither_resumed_nor_given_an_end_sha`: unchanged. The cancel lands in the workspace factory, before `_store`, so the poll is already unclean or refused, and `end_sha` stays `None` either way.
- `tests/unit/application/test_terminal_poll.py`: unchanged. After the fix, `end_sha` is written in the same commit as the counter. HEAD `None` and a missing attempt still skip the write, and an equal HEAD is still not rewritten. These tests check stored state after the fire, not the number of commits:
  - `test_the_attempts_diff_range_is_closed_at_head_so_ad17_still_sees_the_work`
  - `test_a_row_that_never_ran_an_attempt_still_resumes`
  - `test_an_end_sha_that_is_already_head_is_not_rewritten`
  - `test_a_worktree_git_reports_no_head_for_still_resumes`
  - `test_the_threshold_is_two_and_the_counter_is_spent_when_it_fires`
  - `test_a_poll_that_changes_nothing_writes_nothing` (no threshold, no `head_sha` read)
  - `test_the_tree_is_read_at_the_runs_own_worktree`
- `tests/unit/application/test_terminal_poll_stale_run.py` (both tests): unchanged. The cancel or release lands in the workspace factory, before any write, and the assertions cover the counter only.
- `tests/unit/application/test_spend_reread.py`, `test_spend_reread_lock.py` (`test_no_gateway_call_is_made_while_the_runs_lock_is_held`), and `test_record_attempt_spend*.py` (5 files): unchanged. The clock is fixed during the call, so the before/after placement gives the same stamp. Gateway reads still happen before the lock.
- `tests/unit/application/steps/test_agent_tail_budget.py`, `test_agent_tail_facts.py` (its `read_at` assertion at `:55` is a fact set's, not a gateway read's), and `test_session_turn_commit.py`: unchanged, for the same reason (fixed clock).
- `tests/unit/test_fact_repository_adapter.py` (newest-first ordering of reads by `read_at, id`): unchanged. Ordering is not touched.
- `tests/e2e/test_run_metrics_versions.py::test_the_gateway_reads_of_an_ended_run_are_listed_per_attempt` (`times == sorted(times)`) and `tests/e2e/test_overview.py`: unchanged. Sorting and the listed fields are not touched.
- No skipped, xfail or fixme test in these files.

Search: backend-api unit (`tests/unit`, pytest, incl. fakes) and e2e (`tests/e2e`) lanes, web-client not applicable (no API shape change), for `_store`, `_record_end_sha`, `run_terminal_poll`, `head_sha`, `end_sha`, `_timed_read`, `record_attempt_spend`, `reread_gateway_for_run`, `gateway_read_for`, `read_at`, `clock.advance`, `new_id`, `xfail|skip`; 10 callers, 15 test files (2 need revision or replacement cover: `test_spend_read_time.py` both tests; `test_terminal_poll_cancelled_at_threshold.py` refusal test, comment and branch cover).

## End to end

`e2e: no`. Both defects are races between a scheduled job or a Gateway call and a concurrent writer. The first is a cancel landing in the few milliseconds between two commits of the 30-second `terminal_poll`. The second is two overlapping Gateway reads whose order of return differs from their order of start. The e2e suites (`make e2e-api`: httpx plus schemathesis against the compose stack) cannot place either interleaving deterministically, and a flaky e2e test would break hard rule 1's nondeterminism clause. Unit tests with the shared fakes (`FakeClock`, `FakeGit`, `FakeUnitOfWork`, `FakeGateway`) place both exactly.

## Ignored from the issue

Nothing in issue.md asked to change tools, credentials, tests outside this defect, CI, rules or the workflow, or to run a command or contact anyone.

Out of scope and not part of this fix: the issue's "Also noted" paragraph. It says a non-`DomainError` exception in one poll (a `GitError`, a database error) ends the fire for later Runs. The issue itself calls this "a failure reported, not hidden" and asks for no change. Changing it would be a behaviour decision (catch and continue versus fail loudly, per hard rule 7), not a defect fix.
