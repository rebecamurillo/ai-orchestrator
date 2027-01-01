#!/bin/sh
# Issue #71: runs only the reproduction tests with the backend's own test runner.
cd "$(dirname "$0")/../../../backend-api" || exit 2
exec uv run --offline --no-sync pytest -p no:cacheprovider --no-cov \
  tests/unit/application/test_consult_approval_unfrozen.py "$@"
