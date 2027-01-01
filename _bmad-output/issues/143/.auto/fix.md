---
status: done
---

## Auto Run Result

Status: done

Root cause as ANALYSIS.md names it: the walker's two spend writes passed the step context's
pre-attempt Run copy to `record_attempt_spend` without `locked=True`, so the full-row update
wrote `status='running'`/`ended_at=None` back over a `cancel` committed during the attempt.
Both call sites now pass `locked=True`, so the spend columns are added to the Run re-read under
its row lock. No existing test changed.

### Files changed

- `backend-api/src/orchestrator/application/steps/agent_tail.py` — `record_spend` passes `locked=True`.
- `backend-api/src/orchestrator/application/steps/agent_consult_senior.py` — senior-dispatch spend write passes `locked=True`.
- `backend-api/src/orchestrator/application/use_cases/spend.py` — docstring of `locked` no longer says "outside the walk" (it was now inaccurate); no code change.
- `backend-api/tests/e2e/test_cancel_during_attempt.py` — new e2e regression (ANALYSIS `e2e: yes`): a fake-harness agent attempt sleeps, `cancel` is sent, the attempt ends, and for a 5 s window the Run must stay `cancelled` with `ended_at` (database and `/runs/{id}/detail`) and `/instance/activity` must list no working step for it.

### Commands

- `sh _bmad-output/issues/143/repro.sh` — pass (2 passed).
- `make lint` — pass (exit 0).
- `make test` — pass (backend 16435 passed, 2 skipped, coverage gates met; web-client 4083 passed; dashboard 929 passed).
- The new e2e file alone, in the disposable `aio-e2e` stack, brought up the same way `make e2e` does (nothing else was running; the stack was removed afterwards): **not run**. The stack did not start on this host. `aio-e2e-backend-api-1` exited 127 during `up --wait`, and the image build logs show npm skipping the harness CLIs' postinstall scripts (`install-scripts not yet covered by allowScripts` for claude-code and opencode-ai). This is an environment/image issue unrelated to this change, so the new e2e case has not been run to green here and needs `make e2e` on a working host.
