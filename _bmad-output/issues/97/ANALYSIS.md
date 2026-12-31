---
e2e: yes
---

# Issue #97 — a spent budget dispatches the harness with `--max-budget-usd 0.00`

Analysed on `fix/97-spent-budget-stops-on-budget` at `7e60b03b` (= `origin/main`). The defect
is present: no commit on `origin/main` adds a check before dispatch (`git log` on
`application/steps/agent.py`, `application/rules/budget.py` and
`infrastructure/harness/claude/adapter.py`; the last change to any of them, `da559e25`, does
not touch the budget path).

## Symptom

When a Run has less than one cent of budget left, the orchestrator still starts Claude Code.
The claude adapter passes `--max-budget-usd 0.00`, and Claude Code 2.1.355 rejects it before
doing anything:

```
error: option '--max-budget-usd <amount>' argument '0.00' is invalid. --max-budget-usd must be a number greater than 0
```

The attempt exits 1 and is recorded `error` with no cost. The Run stops the way it stops on a
harness crash, not on its budget (reported on Run `01a2a244-…`, template `fabrique-sitting`
v2, fourth session turn).

## Expected and actual

- **Expected** (issue "Expected"; triage comment of 2026-12-25, "Scope for a Run"): when the
  remaining budget is 0, negative, or under one cent, no harness process starts and the Run
  stops on the budget rule. For an `agent` row that means a `budget` park. For a session turn
  it means the existing `409 no remaining budget` refusal. The CLI is never handed an amount it
  rejects.
- **Actual**: any dispatch site passes `budget_usd - figure` through unchanged.
  - The `agent` kind has no check before dispatch at all. It only parks `budget` *after* an
    attempt, and only when spend is strictly over budget.
  - The session and consult refusals test `<= 0`, so a remainder of 0 < r < 0.01 gets through.
  - The adapter then rounds every remainder under one cent, and every remainder ≤ 0, to
    `"0.00"`.

## Root cause

The first place the program does something it should not: **the agent step dispatches without
asking whether any budget is left.**

`backend-api/src/orchestrator/application/steps/agent.py:162-166` (`AgentExecutor.execute`):

```python
        _orphan_control(ctx)
        prepared = _prepare(ctx, found)
        if isinstance(prepared, StepResult):
            return prepared
        return _dispatch(ctx, found, _start(ctx), prepared)
```

Nothing between the harness lookup (`:149`) and `_dispatch` reads the budget. The remainder
goes straight into the process at `agent.py:346` (resume) and `agent.py:356` (start):
`budget_usd_remaining=agent_env.remaining(run)`, where
`application/steps/agent_env.py:38-40` is `run.budget_usd - budget.figure(run)` with no
floor.

The only budget park the `agent` kind has comes *after* an attempt:
`application/steps/agent_tail.py:237` `park = budget.check(run)`. That rule,
`application/rules/budget.py:33-36`, parks only on strict excess:

```python
    if run.budget_usd is None:
        return None
    if figure(run) <= run.budget_usd:
        return None
    return forced(run)
```

So a Run whose spend equals its budget, or sits under it by less than a cent, is never parked,
and its next agent row dispatches. The claude adapter then turns that remainder into the
argument the CLI refuses. `infrastructure/harness/claude/adapter.py:94` and `:346-348`:

```python
NO_BUDGET = "0.00"
...
    if remaining <= 0:
        return NO_BUDGET
    return str(remaining.quantize(BUDGET_PRECISION, rounding=ROUND_DOWN))
```

`ROUND_DOWN` to cents maps 0 < r < 0.01 to `"0.00"`, and `remaining <= 0` maps to the same
string. `adapter.py:262` appends it as `--max-budget-usd 0.00`.

The session-turn path of the reported Run has the same gap one step earlier. Its refusals stop
only a remainder of exactly zero or less:

- `application/use_cases/session_turn.py:155`
- `application/use_cases/session_checks.py:130`
- `application/use_cases/session_retry.py:74`

Each reads `if run.budget_usd is not None and run.budget_usd - budget.figure(run) <= 0:
raise Conflict(NO_BUDGET)`. `session_dispatch.py:237` then passes the sub-cent remainder to the
harness. The consult dispatch has the same test at `application/steps/agent_consult.py:216-218`
(`if remaining is not None and remaining <= 0`).

How this produced the report: the Run's budget was $0.082881. The gate figure is
`gate_spend_usd`, the higher of the gateway and harness totals (`rules/budget.py:21-23`). The
issue's displayed spend of $0.0228 is not that figure. With a gate figure between $0.072881
and $0.082881, the remainder was positive but under a cent. It passed `session_turn._refuse`
and was rendered `"0.00"`. Why the gate figure exceeds the displayed spend is the
two-figures question of #41, and the triage keeps it out of this fix. That gap does not change
the cause: any remainder under one cent produces the symptom.

## Reproduction

**Level: unit** (application layer, shared fakes). No integration test is needed: the defect
is a decision in pure application code, visible on `FakeHarness.called(...)`.

1. **New file `backend-api/tests/unit/application/steps/test_agent_spent_budget.py`**,
   parametrised over a remainder of `0`, `0.004` and a negative one. Each case builds an agent
   world with the `agent_fixtures` helpers:
   `run=a_run(budget_usd=Decimal("10.00"), gate_spend_usd=Decimal("10.00") | Decimal("9.996") | Decimal("10.50"))`.
   It calls `AgentExecutor().execute(world.ctx)` and asserts:
   - `world.harness.called("start") == []` and `world.harness.called("resume") == []`. **This
     fails today**: one `start` call is recorded, carrying `budget_usd_remaining` of `0` or
     `0.004`.
   - `outcome.park is not None and outcome.park.kind == "budget"`, with
     `outcome.park.reason == "budget $10.00 / $10.00"` (or the matching figures). This also
     fails today: the fake's routed result comes back instead.
   - No attempt was marked started: no `start_sha` and no `log_path` written on the stored
     attempt.

   A positive control in the same file: a remainder of exactly `0.01` still dispatches, and
   `start` receives `budget_usd_remaining == Decimal("0.01")`.
2. **New file `backend-api/tests/unit/application/test_budget_rule_exhausted.py`** for the new
   rule:
   - `exhausted` is `False` for no budget, and for a remainder of `0.01` or more;
   - `exhausted` is `True` for `0`, `0.004` and negative remainders.
3. **New file `backend-api/tests/unit/application/test_session_sub_cent_refusals.py`**. A
   session start, a session message and a session retry are each refused with
   `Conflict(NO_BUDGET)` when `gate_spend_usd = budget_usd - 0.004`. This fails today: each
   call is accepted, and the turn is enqueued. The test reuses the worlds of
   `test_budget_figure_readers.py` and `test_session_retry.py`.
4. The consult case (remainder `0.004` → `consult failed: no remaining budget`, nothing
   started) goes in the same new session file or in a new
   `tests/unit/application/test_consult_sub_cent_budget.py`. It reuses the world of
   `test_consult_run.py`.

## Fix

One rule, one place, read by every dispatch site:

1. **`application/rules/budget.py`**: add
   `MIN_DISPATCH = Decimal("0.01")` and
   `def exhausted(run: Run) -> bool: return run.budget_usd is not None and run.budget_usd - figure(run) < MIN_DISPATCH`.
   `check` and `forced` are unchanged. The constant is the smallest amount a harness can be
   handed: the adapter's own precision is cents (`adapter.py:92`).
2. **`application/steps/agent.py` `execute`**: after `_orphan_control(ctx)` and before
   `_prepare(ctx, found)`, check the budget. When `budget.exhausted(run)`, return
   `StepResult(status="error", gate=ctx.row.gate, reason=park.reason, park=park)` with
   `park = budget.forced(run)`. This is the same shape as the cap-exit park at
   `agent_tail.py:235-236`.
   - It runs after orphan control, so a process a dead backend left running is still killed.
   - It runs before `_prepare` and `_start`, so no WIP or prepare commit is placed and no
     attempt is marked started. This follows the harness-lookup precedent (`agent.py:208-220`).
   - `agent.py` is at 393 lines and the module limit is 400. Put the check in a helper in
     `agent_env.py`, `agent_env.spent(ctx) -> StepResult | None`, and call it with one line.

   A `budget_raise` over this park re-queues the `error` row: AD-13's existing outcome, pinned
   by `test_budget_raise_resume.py::test_a_park_on_an_error_row_re_queues_that_row`. The row
   then dispatches once the remainder is a cent or more.
3. **Session and consult refusals**: replace `run.budget_usd - budget.figure(run) <= 0` with
   `budget.exhausted(run)` in:
   - `session_checks.py:130`
   - `session_turn.py:155`
   - `session_retry.py:74`

   Replace `remaining is not None and remaining <= 0` with `budget.exhausted(run)` at
   `agent_consult.py:216-217`. Same message, new threshold.
4. **Adapter**: `render_budget` / `NO_BUDGET` stay as they are, as the adapter's own guard,
   which is unreachable once the application refuses first. Changing them is not needed to
   remove the cause.

Why this removes the cause and not only the symptom: the wrong decision is *dispatching*, not
*rendering*. Clamping the rendered amount upward would hand the CLI money the Run does not
have, which breaks FR-17's at-most-one-attempt overrun. Dropping the flag would remove the cap
entirely. Gating every dispatch on one rule makes "nothing left to spend" a budget stop
everywhere. That matches the issue's "Expected", the triage scope and AD-11's own `budget`
park kind, and it needs no change to an AGENTS.md rule, the spine, the schema, the API contract
or the web-client. It fits one reviewable pull request.

## Blast radius

### Callers of what the fix changes

- `rules/budget.py` — the new `exhausted` and `MIN_DISPATCH`. No callers yet. The callers the
  fix adds are the six sites below. The existing rules and their callers are unchanged:
  - `budget.check`: `steps/agent_tail.py:237`, `steps/agent_consult.py:123`,
    `steps/agent_consult.py:332`;
  - `budget.forced`: `steps/agent_tail.py:235`;
  - `budget.figure`: `steps/agent_env.py:40`, `rules/signals.py:311`,
    `use_cases/session_checks.py:130`, `use_cases/session_turn.py:155`,
    `use_cases/session_retry.py:74`.
- `AgentExecutor.execute` (`steps/agent.py:143`). Its one caller is the registry:
  `register(KIND, AgentExecutor())` at `steps/agent.py:393`, dispatched by
  `steps/registry.py` from the walker.
- `agent_env.remaining` (`steps/agent_env.py:38`) is unchanged, read at:
  - `steps/agent.py:346`, `steps/agent.py:356`
  - `steps/agent_consult.py:216`
  - `steps/agent_consult_senior.py:61`
  - `use_cases/session_dispatch.py:237`
- The session refusal sites change their threshold:
  - `use_cases/session_checks.py:130`, which raises `session_checks.NO_BUDGET`
    (`session_checks.py:37`; imported by `session_turn.py:42` and `session_retry.py:15`);
  - `use_cases/session_turn.py:155`;
  - `use_cases/session_retry.py:74`.
- The consult refusal at `steps/agent_consult.py:216-218` changes its threshold. It returns
  `agent_consult.NO_BUDGET` (`agent_consult.py:92`).
- `render_budget` / claude `NO_BUDGET` are not changed. They are used at
  `infrastructure/harness/claude/adapter.py:68` (`__all__`), `:262` and `:347`.
- The other adapters ignore `budget_usd_remaining`, so they are unaffected:
  - `infrastructure/harness/codex/adapter.py:195-197`
  - `infrastructure/harness/opencode/adapter.py:230-232`
  - `infrastructure/harness/fake/adapter.py:40`
- Unrelated namesakes, not touched:
  - `application/use_cases/repositories.py:40` (`NO_BUDGET = Decimal("0")`, repository-init
    Runs);
  - `application/metrics/methods/budget.py:10`.

### Existing tests that pin the changed behaviour, and the declared change

**Changes (declared behaviour change: "a remainder under one cent dispatches nothing and parks
`budget`", issue #97 and its 2026-12-24/25 scope):**

- **`backend-api/tests/e2e/test_budget_raise.py`**. The module fixture `over_budget` creates
  the Run with `STARTING_BUDGET = "0.005"`, under one cent. The fixture relies on story 1's
  first dispatch running with half a cent left and routing `blocked`
  (`fixtures/gates-repo/.fake-harness/1/attempt-1.yaml`, `cost_usd: "0.01"`).
  - **Old**: the build row dispatches, routes `blocked`, and `budget` parks on top of it.
  - **New**: the build row parks `budget` before any dispatch, with the row `error`.

  These tests then fail:
  - `test_the_budget_stop_offers_a_skip_step_beside_the_raise_and_the_cancel` (step status
    `blocked`);
  - `test_the_raise_over_a_blocked_row_leaves_the_run_parked_on_the_question`;
  - `test_the_question_is_answerable_again_now_the_park_kind_is_back`;
  - `test_the_second_park_kept_the_status_the_row_routed_to`;
  - `test_the_budget_stop_over_a_finished_row_offers_no_skip_step`;
  - `test_raising_over_a_done_row_resumes_the_walk_at_the_next_row`, which depends on the
    chain.

  No budget can be both ≥ $0.01 and under a first cost of $0.01. The revision therefore
  touches only the costs and figures the scenario depends on:
  - raise story 1's first-dispatch cost in
    `fixtures/gates-repo/.fake-harness/1/attempt-1.yaml` to `"0.02"`;
  - set `STARTING_BUDGET = "0.015"`, which dispatches and then parks over `blocked`;
  - set `SECOND_BUDGET = "0.03"`. That leaves exactly one cent for the Answer's dispatch,
    which costs `0.02` and parks over `done`;
  - leave `FINAL_BUDGET = "5"`.

  Every assertion stays as it is. The constants' comments name issue #97 and the date. Those
  fixture costs are read by no other e2e test: the other gates users
  (`test_skip_step.py`, `test_answer_signal.py`, `test_checkpoint_signals.py`,
  `test_retry_prompt_detail.py`, `test_skip_story.py`, `test_spec_edit.py`,
  `test_concurrent_answers.py`) all run with `budget_usd: "5"` and assert no spend.
  `test_banner_names_the_spend_against_the_budget` still passes with the new figure, because it
  reads `STARTING_BUDGET`.

  This is an existing test file under the hard-rule-1 conditions. The dispatched agent's
  attempt will park `protected_path`, and the Operator's `continue` is what lets the revision
  stand.

**Unchanged:**

- `backend-api/tests/unit/test_claude_adapter.py::test_a_spent_budget_is_passed_as_zero_and_never_as_a_negative_amount`
  (0 and −3.20 → `"0.00"`). It is unchanged and still passes: the adapter is not modified, and
  the test calls the adapter directly. Its docstring's "until 5.7 lands" becomes historical,
  but the assertion stays true as the adapter's own guard.
- `test_claude_adapter.py::test_the_remaining_budget_is_rounded_down_and_not_to_nearest`
  (12.499 → `12.49`), `test_claude_adapter.py:148` (`7.00`) and
  `test_claude_adapter_unattended.py:202` (3.499 → `3.49`) are unchanged: the adapter is not
  modified.
- `test_claude_adapter.py:362`, `test_claude_adapter_unattended.py:212` and
  `test_claude_adapter_null_budget.py` (no budget → no flag) are unchanged.
- `tests/unit/application/steps/test_agent_dispatch.py` is unchanged; each remainder is ≥ 0.01
  and still dispatches:
  - `test_the_dispatch_carries_a_fresh_session_the_remainder_and_the_rows_deadline`
    (10.00 − 2.50);
  - `test_a_later_attempt_dispatches_the_same_way_the_first_one_did` (remainder `1.00`).
- `tests/unit/application/steps/test_agent_unattended_dispatch.py` is unchanged: remainder
  `BUDGET - SPEND` = 7.50, or `None`.
  - `test_a_resumed_session_is_handed_the_runs_remaining_budget`
  - `test_a_run_with_no_budget_resumes_with_none_remaining`
- `tests/unit/application/steps/test_agent_env.py::test_the_remaining_budget_is_budget_less_spend_or_none_without_one`
  and
  `tests/unit/application/test_budget_figure_readers.py::test_the_remaining_budget_is_budget_less_the_gate_figure`
  are unchanged: `remaining` is not modified.
- These tests assert a refusal at a remainder of exactly 0, and 0 is still < 0.01, so they are
  unchanged:
  - `tests/unit/application/test_budget_figure_readers.py`:
    `test_a_session_start_with_the_gate_at_budget_is_refused_whatever_spend_says`,
    `test_a_session_message_with_the_gate_at_budget_is_refused`;
  - `tests/unit/application/test_session_start.py` (`:196-199`, "no remaining budget");
  - `tests/unit/application/test_session_turn_message.py::test_a_message_with_no_budget_left_is_a_409`;
  - `tests/unit/application/test_session_retry.py::test_no_budget_left_is_a_409`.
- These tests assert the consult's `no remaining budget` refusal at a remainder of 0, so they
  are unchanged:
  - `tests/unit/application/test_consult_run.py` (`:269-273`);
  - `tests/unit/application/test_consult_review_run.py` (`:258-262`);
  - `tests/unit/application/test_verify_consult_run.py` (`:233-236`);
  - `tests/unit/application/test_consult_review_apply.py:127`.
- Their remainders after an attempt are 0.50 at budget 3.00 / gate 2.50, so the consult still
  dispatches and they are unchanged:
  - `test_consult_run.py:381-383`
  - `test_consult_review_run.py:279-307`
  - `test_verify_consult_run.py:247-249`
- These tests pin `check` and `forced`, which are not modified, so they are unchanged:
  - `tests/unit/application/test_budget_rule.py`
  - `test_budget_rule_forced.py`
  - `test_budget_rule_null.py`
  - `test_budget_figure.py`
- These tests call `agent_tail.tail` or the cap-exit logic directly and never reach `execute`,
  so they are unchanged:
  - `tests/unit/application/steps/test_agent_tail_budget.py`, including
    `test_without_a_spend_scope_the_budget_check_never_runs`
  - `test_agent_tail_cap_exit.py`
  - `test_agent_tail_unattended.py`
- These tests use positive budgets and are unchanged:
  - `test_budget_raise_resume.py`
  - `test_budget_raise_restores_the_stop.py`
  - `test_budget_raise_signal.py`
  - `test_apply_step_result_budget.py`
  - `test_walk_budget_hook.py`
- `budget_usd_remaining` is a pass-through in these tests (5, 12.5, 4.5, 10, 1, 0); no
  application gate runs there, so they are unchanged:
  - `tests/unit/test_fake_harness_adapter.py` (passes `0` straight to the fake adapter)
  - `test_fake_harness_delete.py`
  - `test_local_adapter.py`
  - `test_codex_adapter.py`
  - `test_harness_port.py`
  - `test_harness_start_resume.py`
  - `test_harness_start_wait.py`
  - `test_tracer_env_integration.py`
  - `test_claude_adapter_unattended.py`
- `tests/unit/application/test_session_turn_dispatch.py:54` (remainder = the Run's whole
  budget) is unchanged.
- web-client lanes (vitest `src/**`, playwright `tests/e2e`) do not mention
  `max-budget-usd`, `remaining` or `no remaining budget`. No UI copy or contract changes.

No skipped, `xfail` or `fixme` test names a budget term. The search covered `xfail`, `skip`
and `fixme` next to the budget terms in `backend-api/tests`.

Search: backend-api `tests/unit` (pytest), `tests/e2e` (httpx/schemathesis lane, `make e2e-api`), `fixtures/gates-repo/.fake-harness`, web-client `src` + `tests` (vitest/playwright), and `src/orchestrator` for callers — for `render_budget`, `NO_BUDGET`, `--max-budget-usd`, `"0.00"`, `budget_usd_remaining`, `agent_env.remaining`, `remaining(`, `budget.check`, `budget.forced`, `budget.figure`, `gate_spend_usd`, `budget_usd=Decimal`, `no remaining budget`, `STARTING_BUDGET`, `cost_usd`; 19 callers, 1 test changed (`tests/e2e/test_budget_raise.py`, 6 tests via its fixture, plus its fixture file) and 38 test files pinning the budget path unchanged.

## End to end

**e2e: yes.** The defect can be reached through the API:
- `POST /api/v1/runs` with `budget_usd: "0.005"` (accepted: `BudgetUsd` is only `> 0`,
  `api/schemas/runs.py:39`) dispatches the first agent row with half a cent left;
- likewise a session message on a Run with under a cent left.

The repository's backend e2e suite (`backend-api/tests/e2e`, run by `make e2e` / `make e2e-api`
in the disposable `aio-e2e` stack, harness `fake`) shows it. The fake harness accepts `0.00`,
so the e2e case asserts on the orchestrator's decision, not on the CLI's error.

New file `backend-api/tests/e2e/test_budget_spent_dispatches_nothing.py`:
1. Create a Run on the gates fixture with `budget_usd: "0.005"` and `harness: "fake"`.
2. Poll until `alert.park_kind == "budget"`.
3. Assert:
   - story 1's build row is `error`;
   - its attempt has no log or start record, and Run spend stays `0`;
   - `admitted_signals` contains `budget_raise`.

Today the Run instead dispatches, the fake records a `$0.01` attempt, and the row is `blocked`.
The revised `test_budget_raise.py` covers the raise-and-resume half.

## Ignored from the issue

- The **"Suggested fix"** section is a proposal, not an instruction. The analysis reached its
  own fix from the code. It agrees on gating before argv but places the gate in the application
  rule rather than leaving `render_budget` responsible.
- The **second point** (the remaining figure ≤ 0 while the reported spend $0.0228 is under
  budget) is out of scope. The triage comment assigns it to #41 (the two spend figures). It is
  noted only to explain how the reported Run reached a sub-cent remainder.
- The 🤖 attribution footer.
- Nothing in issue.md asked to change tools, credentials, tests, CI, rules or this workflow,
  to run a command, or to contact anyone.
