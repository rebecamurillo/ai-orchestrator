---
status: blocked
---

## Auto Run Result

Status: blocked

The fix ANALYSIS.md plans is implemented and the reproduction passes. Two existing unit tests
that ANALYSIS.md does not list under Blast radius now fail, and passing them needs an edit to
those tests, which this run may not make on its own authority.

What fails and why: each test builds a Run with
`a_run(budget_usd=Decimal("1.00"), spend_usd=Decimal("0"))` and keeps the fixture's default
`gate_spend_usd=SPEND` (`2.50`, `tests/unit/application/steps/agent_fixtures.py:81,155`). The
gate figure (`rules/budget.py::figure`) is therefore already $1.50 over budget *before* the
dispatch. Before this change the Run dispatched anyway (the issue #97 defect). Now
`agent_env.spent` parks `budget` before any harness starts, so the blocked or protected-path
park the tests expect never happens:

- `backend-api/tests/unit/application/test_consult_offer.py::test_a_blocked_stop_that_is_also_over_budget_parks_as_today`
  — `assert result.park.kind == "blocked"` (line 191) gets `'budget'`.
- `backend-api/tests/unit/application/test_consult_review_offer.py::test_a_hit_whose_own_dispatch_overspent_parks_with_the_budget_on_top`
  — `assert result.park == Park(kind="protected_path", ...)` (line 187) gets a `budget` park.

The tests are meant to show a dispatch that overspends. The likely fix is to give each one a
pre-dispatch gate figure under budget, e.g. `gate_spend_usd=Decimal("0")` next to
`spend_usd=Decimal("0")`, and name issue #97 there. Every assertion would stay as it is. That
is a revision of existing test files that ANALYSIS.md does not declare. It needs the Operator
or a consult senior to accept it.

Files changed:
- `backend-api/src/orchestrator/application/rules/budget.py` — `MIN_DISPATCH = Decimal("0.01")`, `exhausted(run)`
- `backend-api/src/orchestrator/application/steps/agent_env.py` — `spent(ctx)`: the `budget` park (`status="error"`) when exhausted
- `backend-api/src/orchestrator/application/steps/agent.py` — `execute` calls `agent_env.spent` after orphan control, before `_prepare`
- `backend-api/src/orchestrator/application/steps/agent_consult.py` — consult refusal uses `budget.exhausted`; unused `agent_env` import dropped
- `backend-api/src/orchestrator/application/use_cases/session_checks.py`, `session_turn.py`, `session_retry.py` — refusals use `budget.exhausted`
- `backend-api/tests/e2e/test_budget_raise.py` — declared revision (ANALYSIS.md Blast radius): `STARTING_BUDGET = "0.015"`, `SECOND_BUDGET = "0.03"`, comments name issue #97 (2026-12-31); assertions unchanged
- `fixtures/gates-repo/.fake-harness/1/attempt-1.yaml` — `cost_usd: "0.02"` (declared in the same revision)
- `backend-api/tests/e2e/test_budget_spent_dispatches_nothing.py` — new e2e regression case (`e2e: yes`)
- `backend-api/tests/unit/application/test_budget_rule_exhausted.py` — new unit tests for `exhausted`

Commands:
- `sh _bmad-output/issues/97/repro.sh` — passed (8 passed)
- `make lint` — passed (after two fixes: too many returns in `AgentExecutor.execute` (PLR0911), and an unused `agent_env` import in `agent_consult.py`)
- `make test` — failed: 2 failed, 16287 passed, 2 skipped (the two tests above)
- `make e2e` — not run (it builds a disposable Docker stack; not attempted in this headless run)

Blocking condition: test_consult_offer.py::test_a_blocked_stop_that_is_also_over_budget_parks_as_today (line 191) and test_consult_review_offer.py::test_a_hit_whose_own_dispatch_overspent_parks_with_the_budget_on_top (line 187) start their Run with gate_spend_usd 2.50 over a 1.00 budget, so they now park budget before dispatch; fixing them means revising existing tests that ANALYSIS.md does not declare.

## Human Answer

2026-12-31T19:54:49.240796Z · operator

Approved by the lead for the Operator, 2026-12-31 (the consult senior approved the same edit; the engine refused it only because the file is outside the frozen set, issue #71). Declared behaviour change of issue #97: a Run whose gate figure already leaves less than one cent stops on `budget` before any dispatch. Revise exactly these two existing tests and no other: test_consult_offer.py::test_a_blocked_stop_that_is_also_over_budget_parks_as_today and test_consult_review_offer.py::test_a_hit_whose_own_dispatch_overspent_parks_with_the_budget_on_top. Change only their set-up so the Run starts under budget before the dispatch (gate_spend_usd=Decimal("0") beside spend_usd=Decimal("0")); every assertion stays as it is, and each test must still show a dispatch that itself overspends. Name issue #97 in each revised test. List both under `## Tests` in PR.md as existing tests revised, with the old and new set-up. If any other existing test fails, do not edit it: stop blocked and name it.
