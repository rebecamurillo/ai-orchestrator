---
status: done
---

## Auto Run Result

Status: done

Root cause confirmed as ANALYSIS.md names it: `ShellExecutor.execute` passed a hard-coded
`env={}` to `ProcessRunner.start` (`backend-api/src/orchestrator/application/steps/shell.py:79`).
It now passes `command_env(ctx.ports.run_env.project.env_vars)`, or `{}` when there is no
`run_env`. It reuses the existing filter in `application/analysis/tier2.py`, so there is no new
copy of the forbidden list. The stale docstring paragraph now describes what the code does. No
existing test changed, and none needed to (ANALYSIS.md declares no revision).

### Files changed

- `backend-api/src/orchestrator/application/steps/shell.py`: the fix and its docstring.
- `backend-api/tests/e2e/test_shell_project_env.py` (new): the e2e regression case. It creates a
  Project with `E2E_SHELL_VAR=visible` and `OTEL_LOG_E2E_SHELL=filtered-out`, then runs an
  inline Template that this module owns and posts under a fresh name. The Template has a single
  `shell` row. The test reads the row log back through the drawer and log endpoints and asserts
  `visible=visible` and `filtered=unset`. The Template is inline rather than under
  `tests/e2e/templates/` because `tests/unit/test_e2e_fixture_templates.py` pins the exact
  list of files there, and that test is protected.

### Commands

- `sh _bmad-output/issues/40/repro.sh`: passed (5 passed).
- `make lint`: passed (exit 0). The first run failed with one E501 in the new e2e file; I fixed
  it with `ruff format` and re-ran.
- `make test`: passed (exit 0). Backend: 16534 passed, 2 skipped. web-client: 4083 passed.
  dashboard: 929 passed. Coverage thresholds held.
- `make e2e`: not verified. The disposable `aio-e2e` stack never came up: the
  `backend-api` container exited 127 during start-up, before any test ran, so no e2e test,
  old or new, was run. Exit 127 means "command not found" in the container's start-up script
  (`docker-entrypoint.sh`), not a Python error. This change touches only one application-layer
  module, so the failure is outside it. No other containers were running, and the stack was
  torn down by the target's own trap. The new e2e case needs a run on a working stack
  (`make e2e` or CI).
