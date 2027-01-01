---
status: done
---

## Auto Run Result

Status: done

Defect confirmed on this branch: `backend-api/src/orchestrator/application/steps/shell.py:79` starts
every shell command with `env={}`. Fix: pass `command_env(run_env.project.env_vars)` (reused from
`application/analysis/tier2.py`) and rewrite the stale docstring at `shell.py:20-25`. Unit reproduction
goes in `tests/unit/application/steps/test_shell_project_env.py`; e2e: yes (`make e2e-api`). See
`_bmad-output/issues/40/ANALYSIS.md`.
