---
status: done
---

## Auto Run Result

Status: done

Root cause as ANALYSIS.md names it: the three places that make agent-written text (the facts
extractor wrapper, the session-turn reply, agent park reasons) passed it on without the Run's
Project values. Each now redacts with `redaction_forms` of those values, where the text is made.

### Files changed

- `backend-api/src/orchestrator/infrastructure/harness/facts.py` — `RedactingLogFacts` takes an
  optional `run_values` resolver and redacts with `redact_all` over instance secrets plus
  `redaction_forms(run_values(attempt.run_id))`; `build_log_facts(settings, run_values=None)`.
- `backend-api/src/orchestrator/infrastructure/dbos/startup.py`,
  `backend-api/src/orchestrator/infrastructure/facts_jobs.py`,
  `backend-api/src/orchestrator/api/providers_step_drawer.py` — build the registry with
  `project_log_values(session_factory, settings)`.
- `backend-api/src/orchestrator/application/steps/agent_failure.py` — `_project_values` made
  public as `project_values`; new `redacted(result, values)` and `redact_text` helpers.
- `backend-api/src/orchestrator/application/steps/agent_tail.py` — `_route` redacts the routed
  result's `reason`/`park.reason` and the blocking condition.
- `backend-api/src/orchestrator/application/steps/agent_consult.py` — `_parked` and the inline
  `FAILED` reason in `offer` are redacted.
- `backend-api/src/orchestrator/application/use_cases/session_turn.py` — `_reply` redacts before
  `session.capped`.
- New tests: `backend-api/tests/unit/infrastructure/harness/test_facts_registry_run_values.py`
  (every storing composition root passes run values),
  `backend-api/tests/unit/application/steps/test_agent_failure_redacted.py` (the helper's
  branches), `backend-api/tests/e2e/test_project_value_redaction_park_reason.py` (e2e: a
  Project value in a blocked Story file's condition reads `***` in the Run detail's park reason;
  another Project's Run reads it in clear).

No existing test was changed. repro.sh, repro-files.txt and the listed files are unchanged.
The helper went into `agent_failure.py` rather than `agent_tail.py` because
`test_source_limits.py` caps modules at 400 lines.

### Commands

- `sh _bmad-output/issues/163/repro.sh` — pass (11 passed).
- `make lint` — pass (after `ruff format` on the new/changed files).
- `make test` — pass (backend 16730 passed, 2 skipped, coverage thresholds met; web-client and
  dashboard vitest all passed). A first run failed `test_source_limits` on `agent_tail.py`
  (415 lines); fixed by moving the helper, then green.
- `make e2e` / `make e2e-api` — not run (needs the disposable docker stack; not started in this
  headless Run). The new e2e case has not been run yet.
