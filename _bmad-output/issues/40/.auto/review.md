---
status: done
---

## Auto Run Result

Status: done

Checks:
1. Root cause: done. The hard-coded `env={}` at `application/steps/shell.py:79`, which
   ANALYSIS.md names, is replaced by `command_env(run_env.project.env_vars)`, or `{}` when
   there is no `run_env`. There is no special case for the test's input, and the existing
   filter is reused.
2. Reproduction: done. With the production change removed (saved as a patch, not stashed, then
   re-applied), `repro.sh` gave 3 failed, 2 passed, with assertions on the env passed to
   `start` and on the real row log. With the fix: 5 passed. The tree was restored exactly as
   found.
3. Nothing unrelated: done. The diff touches only `shell.py` (the fix and its docstring) and the
   new e2e file `tests/e2e/test_shell_project_env.py`. No formatting churn, no dependency
   change, no CI change.
4. Existing tests: done. None changed, and ANALYSIS.md declares no revision.
5. Rules: done. `application.steps` importing `application.analysis` stays within one AD-2
   layer, and `make lint` (import-linter, test pairs) passed. No secrets: the e2e values are
   non-secret. The docstring describes behaviour and does not narrate the change. The e2e case
   uses its own inline Template, so no shipped template is pinned.
6. Edge cases: done. An empty Project env and a missing `run_env` give `{}` (tested).
   Credential names are filtered (tested). A Project `PATH` is overridden by the runner
   (tested). Concurrency does not apply, because each env is built per call.
7. Reproduction integrity: done. `git diff 39cf4fa4` (the "test: reproduce issue #40" commit)
   touches only `shell.py`, plus the untracked e2e file. No conftest, fixture, marker or runner
   configuration changed.

Extra verification: the e2e Template text (`SHELL_TEMPLATE` with `COMMAND`) passes
`application.templates.validate.validate` with no errors, and `${…:-unset}` does not clash
with the `{{ }}` expression syntax.

Commands: `repro.sh` passed (5 passed). `make lint` passed (exit 0). `make test` passed
(exit 0): backend 16534 passed and 2 skipped, web-client 4083, dashboard 929.

Fixed: nothing. No finding needed a change.

Not verified: the new e2e case has not run (the `aio-e2e` stack failed to start during the fix
stage, and this review did not re-run it).
