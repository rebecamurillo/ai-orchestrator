#!/bin/sh
# Issue #40: a shell row must run with the Project env, filtered by command_env.
# Run from the repository root. Exits non-zero while the defect exists.
set -eu
exec uv run --locked --offline --directory backend-api pytest -q -p no:cacheprovider \
  tests/unit/application/steps/test_shell_project_env.py \
  tests/unit/test_shell_project_env_runner.py
