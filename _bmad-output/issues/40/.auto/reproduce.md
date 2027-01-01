---
status: done
---

## Auto Run Result

Status: done

Test files:
- backend-api/tests/unit/application/steps/test_shell_project_env.py (unit, FakeProcessRunner: Project var reaches `start`'s env; credentials filtered; empty Project / no run_env still `{}`)
- backend-api/tests/unit/test_shell_project_env_runner.py (unit, real RealProcessRunner: `$FOO` written to the row log as `bar`, runner's `PATH` wins over Project `PATH=/evil`)

`sh _bmad-output/issues/40/repro.sh` exits 1 today; with the ANALYSIS.md fix applied temporarily (then reverted) all 5 tests pass and it exits 0.

Last lines of the failing output:

```
>       assert foo == "bar"
E       AssertionError: assert '' == 'bar'
tests/unit/test_shell_project_env_runner.py:32: AssertionError
=========================== short test summary info ============================
FAILED tests/unit/application/steps/test_shell_project_env.py::test_a_project_variable_reaches_the_shell_command
FAILED tests/unit/application/steps/test_shell_project_env.py::test_orchestrator_credentials_in_the_project_env_never_reach_the_shell_command
FAILED tests/unit/test_shell_project_env_runner.py::test_a_shell_row_logs_the_project_variable_under_the_runners_path
3 failed, 2 passed in 0.93s
```
