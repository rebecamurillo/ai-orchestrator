---
status: done
---

## Auto Run Result

Status: done

Checks:
1. Root cause: fixed at `application/steps/agent.py:163`, the site ANALYSIS.md names. `agent_env.spent` parks `budget` before `_prepare`. The new rule `budget.exhausted` (under `MIN_DISPATCH = 0.01`) replaces the `<= 0` tests at the session and consult sites. The code has no special case for the test inputs.
2. Reproduction: with the `backend-api/src` diff reverted, repro.sh gave 7 failed, 1 passed (the one-cent control). With the fix restored, 8 passed. The tree was restored exactly (`git apply -R` and then `git apply` of the same patch).
3. Unrelated changes: none. Every hunk serves the fix, a declared test revision, or a new test. There are no dependency or CI changes.
4. Existing tests: `test_budget_raise.py` and its fixture cost are declared in ANALYSIS.md. The two consult-offer tests were approved by the Operator's answer of 2026-12-31. Only their set-up changed, every assertion is unchanged, and each names issue #97.
5. Rules: the change stays in the application layer and imports nothing forbidden. `make lint` passed, including import-linter and the test-pairs check. Comments state a hazard and the issue.
6. Edge cases: zero, under a cent and negative remainders are covered, along with no budget and exactly one cent. Orphan control still runs before the park. The session enqueue-to-dispatch window is listed in PR.md under "Not verified".
7. Since `d3606140` (test: reproduce issue #97), no change touches conftest, test configuration, shared fixtures used by repro.sh, skip or xfail markers, or runner include and exclude lists. `fixtures/gates-repo/.fake-harness/1/attempt-1.yaml` is e2e-only, and repro.sh does not read it.

Finding fixed:
- `backend-api/tests/e2e/test_budget_spent_dispatches_nothing.py:127`: the docstring said the fake's first attempt costs `$0.01`. The fixture now scripts `$0.02`, so the docstring was corrected to match.

Commands:
- `sh _bmad-output/issues/97/repro.sh`: 8 passed.
- `make lint`: passed.
- `make test`: passed. Backend: 16289 passed, 2 skipped. web-client: 4068 passed. dashboard: 929 passed.
- `make e2e`: not run.
