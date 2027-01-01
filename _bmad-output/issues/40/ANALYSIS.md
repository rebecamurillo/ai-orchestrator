---
e2e: yes
---

# Issue #40 — shell rows run with an empty env

## Symptom

A `shell` row (`run:` in a template) starts its command with no Project variables. A command
that reads a Project variable such as `FOO` sees it unset. The only workaround is to write the
value into the command itself. The spine (`_bmad-output/architecture/ARCHITECTURE-SPINE.md:826`:
"command in the worktree with the Project env") and the guide (`guide/workflows/customize.md:126`:
"Runs the command in the Run's worktree with the Project's env") both say the opposite.

The Operator settled which side is right on 2027-01-01 (issue comment): the code changes to match
the spine and the guide. So this is a defect, not a product decision still to make.

## Expected and actual

- **Expected:** with a Project variable `FOO=bar`, a row `run: echo "$FOO"` writes `bar` to its
  row log. The Project variables are filtered the same way tier-2 analysis commands filter them
  (`command_env`): `GITHUB_TOKEN` and `DATABASE_URL` are dropped, and so is every name starting
  with `LITELLM_`, `LANGFUSE_`, `ORCHESTRATOR_` or `OTEL_LOG_`. `PATH`, `HOME`, `LANG`, `TERM`
  and `GIT_TERMINAL_PROMPT` still come from the runner and take precedence over a Project
  variable of the same name. A Project with no variables behaves exactly as it does today.
- **Actual:** the process receives only what `RealProcessRunner._child_env` adds (`PATH`, `HOME`,
  `LANG`, `TERM`, `GIT_TERMINAL_PROMPT`, the descendant marker). `$FOO` is empty and the log holds
  an empty line.

## Root cause

`backend-api/src/orchestrator/application/steps/shell.py:79`

```python
        handle = process.start(command, cwd=cwd, env={}, timeout_min=timeout_min, log_path=log)
```

The executor hard-codes `env={}`. `RealProcessRunner._child_env`
(`backend-api/src/orchestrator/infrastructure/process/runner.py:211-222`) builds the child env as
`{**caller_env, PATH…, HOME…, LANG…, TERM…, GIT_TERMINAL_PROMPT…, marker}`. With `caller_env`
empty, no Project variable can reach the command, whatever the Project stores.

The docstring that justifies this is stale (`shell.py:20-25`):

```text
**Project environment variables are not wired in yet.** … `StepContext` carries no field that
could without storing the plaintext in `step_run.with_resolved` … `env={}` is the honest value
until that plumbing exists
```

That plumbing exists now:
- the walker resolves `run_env` for every executor step
  (`infrastructure/dbos/walker.py:226-227`:
  `step = replace(step, run_env=deps.read_environment(UUID(run_id)))`), and production wires
  `read_environment` (`infrastructure/dbos/startup.py:201`);
- `RunEnvironment.project.env_vars` holds the decrypted variables, with `repr=False`, and they
  are never written to `with_resolved` (`application/steps/context.py:95-110`, `:147`);
- agent rows already read them from there (`application/steps/agent_env.py:32`,
  `project_env=run_env.project.env_vars`);
- the credential filter already exists in the application layer
  (`application/analysis/tier2.py:52-67`, `FORBIDDEN_NAMES`, `FORBIDDEN_PREFIXES`,
  `command_env`).

The defect was never fixed: `git log` on `shell.py` shows only `b89537b0` (#53, remote refs),
`76462d19` and `15708a16` since then, and all three leave `env={}` in place.

## Reproduction

- **Level:** unit (no Postgres, no network). The executor takes its runner through the
  `ProcessRunner` port, and `tests/unit/fakes/process.py::FakeProcessRunner` records the `env` of
  every `start` call.
- **File (new):** `backend-api/tests/unit/application/steps/test_shell_project_env.py`. It uses
  `tests.unit.step_fixtures.a_context`/`an_environment`, with
  `project=ProjectContext(env_vars=…)`, and `a_row(kind="shell", …)`.
- **Assertion that fails today:**
  ```python
  env = an_environment(project=ProjectContext(env_vars={"FOO": "bar"}))
  ShellExecutor().execute(a_context(a_shell_row(), env=env, process=runner))
  [call] = runner.called("start")
  assert call["env"] == {"FOO": "bar"}          # today: {}
  ```
- **Tests in the same file:**
  - Filtering: `env_vars={"FOO": "bar", "GITHUB_TOKEN": "x", "DATABASE_URL": "x",
    "LITELLM_API_KEY": "x", "LANGFUSE_SECRET_KEY": "x", "ORCHESTRATOR_TOKEN": "x",
    "OTEL_LOG_X": "x"}` must give `call["env"] == {"FOO": "bar"}`. This passes today only
    because nothing is passed at all.
  - A Project with no variables, or a context with no `run_env`, still passes `{}`. This is the
    regression guard for "behaves exactly as today".
  - Runner precedence, pinned for a shell row: a test next to
    `tests/unit/test_process_runner.py` (real runner, `echo "$PATH"` written to a log) in which a
    Project `PATH=/evil` still yields the runner's `PATH`. `runner.py` is not changed; this
    only pins it.

## Fix

In `backend-api/src/orchestrator/application/steps/shell.py`:

1. Build the env from the Run's environment, filtered through the one existing function:
   ```python
   from orchestrator.application.analysis.tier2 import command_env
   ...
   run_env = ctx.ports.run_env
   env = command_env(run_env.project.env_vars) if run_env is not None else {}
   handle = process.start(command, cwd=cwd, env=env, timeout_min=timeout_min, log_path=log)
   ```
   `application.steps` importing `application.analysis` stays inside one AD-2 layer, and no
   module under `application/analysis/` imports `application.steps`, so there is no cycle.
   No third copy of the forbidden list is written. An alternative with the same effect is to move
   `command_env` and its two tuples to a neutral application module and re-export them from
   `tier2`. The direct import is the smaller change.
2. Rewrite the stale docstring paragraph (`shell.py:20-25`) to state what the code now does: the
   Project's variables, filtered by `command_env`, under the runner's five names. The harness
   contract (`ORCH_*`, `LITELLM_*`, `LANGFUSE_*`, `TRACEPARENT`) is not given to shell rows.

This removes the cause and not only the symptom. The executor stops discarding a value the walker
already resolves for it. The filter guarantees that a credential of the orchestrator never
reaches the shell process even if a Project somehow stores one
(`domain/entities/project.py:43-53` already refuses `GITHUB_TOKEN` on save). The runner's
override order keeps the five base names authoritative. Not changed: the `ProcessRunner` port,
the runner, agent rows, `git.*` rows, the spine and the guide. One reviewable PR covers it.

## Blast radius

**Symbols the fix changes or newly uses**

- `ShellExecutor.execute` (`application/steps/shell.py:67`). Registered once by
  `register(KIND, ShellExecutor())` (`shell.py:139`). Callers reach it through the registry
  only. Module import sites:
  - `backend-api/src/orchestrator/infrastructure/dbos/startup.py:54` (registry fill, `noqa: F401`)
  - `backend-api/tests/unit/test_shell_executor.py`
  - `backend-api/tests/unit/application/steps/test_shell_remote_refs.py:13`
  - `backend-api/tests/unit/test_process_step_log_names.py`
- `command_env` (`application/analysis/tier2.py:61`). Its signature and behaviour do not change;
  it gains one caller. Existing hits:
  - `backend-api/src/orchestrator/application/analysis/tier2.py:116` (tier-2 commands)
  - `backend-api/tests/unit/application/analysis/test_tier2.py:20,199`
  - (`infrastructure/git/subprocess_git.py:121` `command_environment` is a different function,
    not touched.)
- `RunEnvironment.project.env_vars` is read, not changed. Existing reader:
  `application/steps/agent_env.py:32`.

**Existing tests that touch the behaviour**

- `tests/unit/test_shell_executor.py`: every test builds
  `StepPorts(..., process=process)` with no `run_env`, so the fix sends `env={}` as before. None
  asserts on `env`. **Unchanged.**
- `tests/unit/application/steps/test_shell_remote_refs.py` (`test_the_origin_is_fetched_and_the_command_then_runs`,
  `test_a_failed_fetch_parks_and_runs_no_command`): these use `step_fixtures.an_environment()`,
  whose `project` defaults to an empty `ProjectContext`, so the env is still `{}`. They assert
  only `cmd`, fetch calls and park. **Unchanged.**
- `tests/unit/test_process_step_log_names.py`: passes `env=an_environment(bmad_version=…)` with
  an empty Project env and asserts log names only. **Unchanged.**
- `tests/unit/application/analysis/test_tier2.py` (`command_env` assertion at :199, the
  forbidden-names test around :185-199, and `test_the_project_env_is_not_in_the_ports_repr`):
  `command_env` is not modified. **Unchanged.**
- `tests/unit/test_step_executor_registry.py`, `tests/unit/application/templates/test_step_kind_registry.py`:
  the registry entry is unchanged. **Unchanged.**
- Look-alike `env == {}` assertions found by the search, for other executors, not shell:
  `tests/unit/test_bmad_install_executor.py:75` (`bmad.install`) and
  `tests/unit/application/steps/test_agent_render.py:142` (agent render). **Unchanged**, because
  their executors are not touched.
- e2e (`backend-api/tests/e2e/`): no test asserts that a shell row lacks Project variables. The
  fixture Projects in `test_chat_repositories.py:66`, `test_overview.py:120` and
  `test_overview_reads.py:104` have `env_vars_enc=()`, and the ones in `test_project_package.py:310`
  have `env_vars: []`. `test_projects.py` and `test_mcp_setup_path.py` set env vars but run no
  shell row. **Unchanged.**
- web-client (vitest, playwright) and dashboard: they do not see process envs. **Unchanged.**
- No skipped, xfail or fixme test names shell env.

**Declared behaviour changes**

- `shell` row process env: old `{}` → new `command_env(run_env.project.env_vars)`. Declared by
  the Operator's decision of 2027-01-01 on issue #40. No existing test pins the old value, so no
  protected test file needs revising. All new assertions go in the new test file.

Search: backend unit (`tests/unit/**`), backend e2e (`tests/e2e/**`), shell-related templates
fixtures, web-client/dashboard not applicable, for `ShellExecutor`, `steps.shell`,
`steps import shell`, `env=`, `"env"]`, `command_env`, `run_env`, `env_vars`, `with the Project
env`; 5 callers, 9 tests/test files (all unchanged).

## End to end

`e2e: yes`. The defect is reachable through the API: save a Project with an env var
(`PUT /api/v1/projects/...`, `env_vars`), start a Run of a suite-owned fixture template whose
`shell` row prints the variable, then read the row log through the step-log endpoint that
`backend-api/tests/e2e/test_step_logs.py` already uses. The repository's e2e suite is
`make e2e-api` / `make e2e` (httpx scenarios in `backend-api/tests/e2e/`, disposable `aio-e2e`
stack). The case must use a fixture template under `tests/e2e/templates/`, never a shipped one
(hard rule 6). It should use a non-secret value (e.g. `E2E_SHELL_VAR=visible`), because the log is
read back.

## Ignored from the issue

- The original report asks to "decide which side is right: the code … or the spine is
  amended". The Operator already decided this in the 2027-01-01 comment, so this analysis does
  not reopen it.
- Nothing in issue.md asks to change tools, credentials, tests, CI, rules or the workflow, to run
  a command, or to contact anyone. The comments' "Out of scope" list (no harness contract for
  shell rows, no change to agent or `git.*` rows, the spine or the guide, no masking of printed
  values) is consistent with the fix above.
