---
number: 145
title: "Run writers that can overwrite a concurrent signal or hold the Run's lock across Gateway calls (follow-up of #143)"
state: "open"
labels: ["bug", "issue-bugfix", "P3"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/145"
created_at: "2027-01-01T05:44:22Z"
updated_at: "2027-01-01T11:05:26Z"
fetched_at: "2027-01-02T03:03:49.455769Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
Follow-up of #143 (PR #144). The review of that fix went through every place that writes a Run and found three more that can go wrong under a concurrent signal or a slow Gateway. None was changed by #144. All three are read from the code; none was reproduced.

Background: `SQLAlchemyRunRepository.update` sets every column on the row, and SQLAlchemy emits the columns that differ from what the session loaded. A writer is therefore exposed when the Run it writes was read in another session (or before a rollback), or when it changes `status` without holding the Run's row lock.

## 1. `_write_dependency_park` writes a dependent Run's status from an unlocked read

`infrastructure/db/writers.py` (`_write_dependency_park`, reached from the predecessor's failure and from `application/jobs/dependency_sweep.py`): the dependent Run comes from `list_dependents`, unlocked, and the function sets it `needs_you`.

Scenario: the Operator cancels a queued dependent Run in the same instant its predecessor fails, or the sweep runs. `needs_you` overwrites `cancelled`. The window is milliseconds.

Expected: the dependent is re-read under its lock before the write, and a Run that is already terminal is left as it is (hard rule 4).

## 2. `reread_gateway_for_run` holds the Run's lock across one Gateway call per attempt

`application/use_cases/spend.py` (`reread_gateway_for_run`): `get_for_update` first, then a Gateway read for every harness attempt of the Run. The client waits up to 10 s per phase and per page.

Scenario: the Gateway is slow or unreachable while the re-read job runs on a Run with many attempts. The Run's row stays locked for the whole loop: a `cancel`, a `pause`, an answer, or opening the Run's detail (which updates `last_opened_at`) waits.

Expected: read the Gateway for all attempts first, then lock and write, as #144 did for `record_attempt_spend`.

## 3. `terminal_poll._store` after a rollback in the same fire

`application/jobs/terminal_poll.py` (`_store`): the Run copy comes from `_polled`, read at the start of the fire in the same session. If a rollback earlier in that fire expired the identity map, a stale `needs_you` / `terminal_session=True` can overwrite a `cancel` or a `terminal_release`. Low likelihood.

## Also

- `locked=False` of `record_attempt_spend` is no longer passed by any caller in `src` after #144; making the lock the only behaviour would touch an existing test file.
- Two small counters are read and written without a lock (`activity.py`, `open_run.py`): two concurrent writes can lose one increment or one timestamp. No status is at risk.
```

## Comments

### Comment by BeckyM-ai (COLLABORATOR), 2027-01-01T06:07:56Z

```text
Also left by #144: a dedicated end-to-end case for a cancel sent while an agent attempt runs (Run `cancelled`, `/instance/activity` lists nothing for it, and the attempt's `attempt_end` gateway read exists so the spend write was reached). The case written for #144 never started its Run in CI (the build attempt ended `error` before any harness started) and was withdrawn; the race is pinned at unit level.
```

### Comment by BeckyM-ai (COLLABORATOR), 2027-01-01T11:05:24Z

```text
Decision 2027-01-01 (the lead, on the Operator's instruction to fix the remaining issues with no new behaviour): fix all three writers now with the pattern of #144 (slow reads first, then the Run's row lock, then the write), and write nothing to a Run whose status moved on.

**State on main (808ec9a3):** all three are still true. Two paths in the issue have moved.
1. `_write_dependency_park` is in `application/use_cases/writers.py:338-356`, not `infrastructure/db/writers.py`. It writes `needs_you` over the copy it was given. That copy comes unlocked from `list_dependents` (`infrastructure/db/repositories/runs.py:273-287`) or from `list_by_status("queued")` in the sweep. The sweep is `application/use_cases/dependency_sweep.py:23-37` and runs at startup only (`infrastructure/dbos/startup.py:342`). Nothing checks the status again before the write.
2. `reread_gateway_for_run` (`application/use_cases/spend.py:115-133`) takes `get_for_update` and then makes one Gateway call per harness attempt inside the lock. `record_attempt_spend` already reads the Gateway before the lock (`spend.py:90-96`).
3. `terminal_poll._store` (`application/jobs/terminal_poll.py:135-142`) writes the copy read at the start of the fire (`terminal_poll.py:105-114`). Sessions do not expire on commit (`infrastructure/db/session.py:16`), so only columns that differ are sent. A rollback in the same session (`infrastructure/db/writers.py:80-84`) expires the loaded row. After that, a stale `needs_you` / `terminal_session=True` is sent over a newer status.

**Expected**
- `_write_dependency_park` re-reads the dependent with `runs.get_for_update`. It writes the park only if the Run is still `queued`, still has an empty `engine_ref`, and still lists the predecessor. Otherwise it writes nothing: no update, no record, no announcement. A cancelled dependent stays `cancelled`.
- `reread_gateway_for_run` works in three phases:
  1. List the harness attempts and read the Gateway for each one, with no lock held.
  2. Open the unit of work and take `get_for_update`.
  3. Add the gateway reads, recompute the five columns and write.
  The columns it writes and `spend_usd` stay as they are today. A missing Run is still `NotFound`.
- `_store` writes the counter inside its unit of work, over a `get_for_update` read. It writes only while that read is still `needs_you` with `terminal_session` true. It changes only `terminal_clean_polls`.
- Unit tests with the shared fakes:
  - a dependent cancelled between the read and the park stays `cancelled`;
  - no Gateway call is made while the Run's lock is held;
  - a Run cancelled or released during the fire is not written by `_store`.
- An end-to-end case "cancel during an agent attempt" is optional. It is possible with the fake harness: a scenario with `sleep_seconds`, as `tests/e2e/test_conversation_stop.py:63` and `433-461` already do for a turn. The test must wait until the attempt is `running` before it sends `cancel`. If the attempt still ends before any harness starts, leave the case out and say why in the pull request. The unit tests are the required proof.

**Out of scope**
- Removing `locked=False` from `record_attempt_spend` (all callers in `src` pass `locked=True`, for example `application/steps/agent_tail.py:220-222`; changing it touches an existing test).
- The unlocked counters in `activity.py` and `open_run.py`.
- Any change to the enqueue branch of `resolve_dependent`.

Ready for `issue-bugfix`.
```
