# fix: shell rows ran without the Project's env vars (#40)

## Defect

A `shell` row (`uses: shell`, `with.command`) started its command with none of the Project's
variables. With a Project variable `FOO=bar`, a row running `echo "$FOO"` wrote an empty line
to its row log. The spine (`ARCHITECTURE-SPINE.md:826`, "command in the worktree with the
Project env") and the guide (`guide/workflows/customize.md:126`) both say the command gets
the Project's env. The Operator decided on 2027-01-01, in a comment on the issue, that the code
changes to match them.

## Root cause

`backend-api/src/orchestrator/application/steps/shell.py:79` called
`process.start(command, cwd=cwd, env={}, …)` with a hard-coded empty env.
`RealProcessRunner._child_env` (`infrastructure/process/runner.py:211-222`) builds the child env
as `{**caller_env, PATH, HOME, LANG, TERM, GIT_TERMINAL_PROMPT, marker}`. An empty caller env
meant no Project variable could reach the command. The module docstring gave the reason as
missing plumbing, but that plumbing already exists. The walker resolves `run_env` for every
executor step (`infrastructure/dbos/walker.py:226-227`).
`RunEnvironment.project.env_vars` holds the decrypted variables and is never written to
`with_resolved`. Agent rows already read it (`application/steps/agent_env.py:32`).

## Fix

`ShellExecutor.execute` now passes `command_env(ctx.ports.run_env.project.env_vars)`. When the
context has no `run_env`, it passes `{}` as before. `command_env`
(`application/analysis/tier2.py`) is the filter tier-2 analysis commands already use. It drops
`GITHUB_TOKEN`, `DATABASE_URL` and every name starting `LITELLM_`, `LANGFUSE_`, `ORCHESTRATOR_`
or `OTEL_LOG_`. The import stays inside the application layer, and no copy of the forbidden
list is added. The runner still sets `PATH`, `HOME`, `LANG`, `TERM` and
`GIT_TERMINAL_PROMPT` over any Project variable with the same name. The stale docstring
paragraph now describes this. The harness contract (`ORCH_*`, `TRACEPARENT`, …) is still not
given to shell rows. Nothing else changed: the `ProcessRunner` port, the runner, agent rows,
`git.*` rows, the spine and the guide.

## Tests

- Reproduction (`_bmad-output/issues/40/repro.sh`, new unit files):
  - `tests/unit/application/steps/test_shell_project_env.py` (`FakeProcessRunner`): a Project
    variable reaches `start`'s env. The orchestrator's credentials in the Project env are
    filtered out. A Project with no variables, or a context with no `run_env`, still gets `{}`.
  - `tests/unit/test_shell_project_env_runner.py` (real `RealProcessRunner`): the row log holds
    `bar`, and the runner's `PATH` beats a Project `PATH=/evil`.
  - Without the fix: 3 failed, 2 passed. With the fix: 5 passed.
- Existing tests: none changed. No existing test pinned the old `env={}`.
- End to end (new): `tests/e2e/test_shell_project_env.py` creates a Project with
  `E2E_SHELL_VAR=visible` and `OTEL_LOG_E2E_SHELL=filtered-out`. It posts its own inline
  one-row `shell` Template, so no shipped template is read, then runs it and reads the row log
  through the drawer and log endpoints. It asserts `visible=visible` and `filtered=unset`. The
  Template passes `validate` with no errors. It is inline because
  `tests/unit/test_e2e_fixture_templates.py` pins the list of files under
  `tests/e2e/templates/`.
- `make lint` passed. `make test` passed: backend 16534 passed and 2 skipped, web-client 4083
  passed, dashboard 929 passed.

## Not verified

- The new e2e case has not run. `make e2e` did not reach any test during the fix: the
  `aio-e2e` stack's `backend-api` container exited 127 during start-up. This review did not
  re-run it. The end-to-end path (Project env saved encrypted, decrypted by the walker, seen by
  the real process in the stack) needs `make e2e` or CI.
- `make e2e-ui` and `make durability` were not run.
