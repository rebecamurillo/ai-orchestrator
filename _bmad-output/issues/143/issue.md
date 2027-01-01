---
number: 143
title: "A cancel sent while an agent attempt runs is overwritten by the attempt's spend write: the Run reads running again and blocks every hold (seen as flaky hold e2e tests)"
state: "open"
labels: ["bug", "issue-bugfix", "P1"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/143"
created_at: "2027-01-01T03:56:51Z"
updated_at: "2027-01-01T04:52:37Z"
fetched_at: "2027-01-01T04:53:11.572992Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

````text
Flaky `e2e-api`, seen in CI on 2027-01-01 (run 53064278940, first attempt, branch of #138 at 7d927efe). The re-run of the same job on the same commit passed, and so did the pull-request run of the same tree.

## Failures

```
FAILED tests/e2e/test_initiative_reopen.py::test_upgrade_prepare_under_a_hold_cancels_a_parked_conversation
  Failed: the instance to have no working step did not happen within 120s; last read:
  [{'run_label': 'e2e-gates-… · epics/gates-…', 'path': 'stories[1].build', 'kind': 'agent', 'started_at': None}]
FAILED tests/e2e/test_instance.py::test_a_hold_is_placed_read_back_replaced_and_released
  409: 1 working steps stand against the hold; nothing was held
FAILED tests/e2e/test_instance.py::test_a_run_started_under_a_hold_waits_queued_then_finishes_after_release
  409: same
3 failed, 202 passed
```

## Cause, as far as the log shows

The three tests need an instance with no working step. A Run started by an earlier module was still walking: its label `e2e-gates-<hex> · epics/gates-<hex>` is the one `tests/e2e/test_answer_signal.py` creates (`save_epic_pair(api, "e2e-gates")`, the only module that uses that exact name). The row standing against the hold is `stories[1].build` with `started_at: None`, and it was still there after 120 s.

So either that module does not wait for its Run to end (or cancel it) before the next module starts, or the Run was cancelled and a row still reads as working afterwards (`started_at` is null, which suggests a row marked working that never started an attempt).

## To do

- Make the module that owns the Run wait until it is terminal (the way `test_concurrent_answers` was fixed in PR #19), or cancel it in a `finally` and wait for the cancel to land.
- Check the second reading: if a cancelled Run can leave a row that `instance/activity` reports as working with no `started_at`, that is a product defect and not a test one (the hold would then be refused on a real instance too).

Same family as the flaky `test_run_creation` case noted on 2026-11-06. Not verified: which of the two readings holds; the order of the modules in that CI run.
````

## Comments

### Comment by BeckyM-ai (COLLABORATOR), 2027-01-01T04:52:34Z

```text
Triage 2027-01-01, against main 188f7e11. The second reading holds: this is a product defect, not a test one. The three end-to-end failures are its symptom. It failed a second time the same night (run 53085180996), with the same order of events.

**Mechanism** (read from the `Backend log` step of both failed jobs, which CI prints only on failure, and from the code):

1. `start_attempt` moves an `agent` row to `running` and opens its attempt. `use_cases/walk.py` (`run_row`) has read the Run once into the step context, status `running`. The harness starts.
2. A `cancel` signal commits: the Run becomes `cancelled`, `ended_at` is set. The row is not skipped because it has started (`use_cases/signal_effects.py`). The engine is told to cancel the workflow.
3. The harness returns. `steps/agent_tail.py` (`finish` → `tail` → `record_spend`) calls `record_attempt_spend(spend_ports, require_run(ctx), attempt, result.usage)` **without `locked=True`** (`agent_tail.py:220` at 188f7e11).
4. `use_cases/spend.py::record_attempt_spend` builds the updated Run from that stale copy (`run.model_copy(update={spend…})`) and calls `runs.update`, which writes every mutable column, `status` and `ended_at` included. **The cancel is overwritten: the Run is `running` again.**
5. DBOS stops the workflow before its next step (`Workflow … was cancelled during execution`), so `apply_step_result` never runs and the row never leaves `running`.
6. `use_cases/instance_activity.py` (`working_steps`) lists the row: kind `agent`, `started_at: None` (its attempt is closed). No walker will touch the Run again, so it never clears, and every `POST /instance/hold` answers 409.

In CI the window is the ~110 ms between `start_attempt` and the spend write of the fake harness (24.855 → 24.964 in one run, 57.553 → 57.676 in the other), and `tests/e2e/test_answer_signal.py`'s teardown cancel lands in it about one run in ten. With a real harness the window is the whole attempt: an Operator who cancels a Run while an agent works gets a Run that reads `running` again once the process returns, with a stale `ended_at`, walked by nothing, and standing against every upgrade hold until a second `cancel`.

The code involved did not change on 2026-12-31: `spend.py`, the `record_spend` call and `runs.update` are as they were. `record_attempt_spend` already has the remedy for this race: `locked=True` re-reads the Run under its row lock (`get_for_update`) before writing, its docstring names "a writer … whose copy may predate a `cancel`", and `use_cases/session_turn.py` passes it.

**Impact:** a cancelled Run returns to `running` (hard rule 4: a terminal Run status is never left); upgrades are refused; one CI run in ten fails. P1.

**Scope for a Run (`issue-bugfix`):**
- the walker's spend write re-reads the Run under its lock before writing, so a `cancel` (or any status change) committed while the attempt ran is kept: `steps/agent_tail.py` and the same stale-copy call in `steps/agent_consult_senior.py`. Whether `record_attempt_spend` should always lock, or write only its spend columns, is the Run's to weigh; the smallest correct change wins;
- check every other caller of `runs.update` on a Run read before a harness or a long operation (the gateway re-read job, metrics, conversation writers) for the same pattern, and list what was found;
- reproduction at unit level: a cancel committed between the context read and the spend write leaves the Run `cancelled` with its `ended_at`; an end-to-end case: cancel during a slow fake-harness attempt, then the Run reads `cancelled` and `/instance/activity` lists nothing for it.
- `tests/e2e/test_answer_signal.py`'s teardown may wait for its Run to be terminal, so a leftover Run fails in its own module.

Not verified: no run reproduced it on purpose; the mechanism is read from two CI backend logs and the code.
```
