#!/bin/sh
# Issue #135: runs the reproduction tests only, with backend-api's own runner (uv + pytest).
# Exits non-zero while the defect exists, zero once it is fixed. No network, no install.
set -eu
cd "$(dirname "$0")/../../../backend-api"
exec uv run --no-sync --offline pytest -q -p no:cacheprovider \
  tests/unit/test_subprocess_git_ls_remote_failure.py \
  tests/unit/test_git_failures_named_by_cause.py
