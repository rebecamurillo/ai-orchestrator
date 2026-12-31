---
status: done
---

## Auto Run Result

Status: done

A Run with less than one cent of budget left (`budget.exhausted`) now dispatches nothing:
- an `agent` row parks `budget` before any commit or harness start;
- session start, message and retry, and consults, are refused `no remaining budget`.

The two existing tests named in the Operator's answer of 2026-12-31 were revised in set-up only
(`gate_spend_usd=Decimal("0")` beside `spend_usd=Decimal("0")`). Their assertions are
unchanged, and each docstring names issue #97.

Files changed (fix attempt 1 is already committed by the orchestrator; this attempt adds the
last two):
- `backend-api/src/orchestrator/application/rules/budget.py`
- `backend-api/src/orchestrator/application/steps/agent_env.py`
- `backend-api/src/orchestrator/application/steps/agent.py`
- `backend-api/src/orchestrator/application/steps/agent_consult.py`
- `backend-api/src/orchestrator/application/use_cases/session_checks.py`
- `backend-api/src/orchestrator/application/use_cases/session_turn.py`
- `backend-api/src/orchestrator/application/use_cases/session_retry.py`
- `backend-api/tests/e2e/test_budget_raise.py` (declared revision)
- `fixtures/gates-repo/.fake-harness/1/attempt-1.yaml` (declared revision)
- `backend-api/tests/e2e/test_budget_spent_dispatches_nothing.py` (new e2e regression)
- `backend-api/tests/unit/application/test_budget_rule_exhausted.py` (new)
- `backend-api/tests/unit/application/test_consult_offer.py` (Operator-approved set-up revision)
- `backend-api/tests/unit/application/test_consult_review_offer.py` (Operator-approved set-up revision)
- `_bmad-output/issues/97/PR.md`

Commands:
- `sh _bmad-output/issues/97/repro.sh`: passed (8 passed)
- `make lint`: passed
- `make test`: passed (backend 16289 passed, 2 skipped; web-client 4068 passed; dashboard 929 passed)
- `make e2e`: not run (it builds a disposable Docker stack)
