#!/bin/sh
# Issue 111: runs only the reproduction tests with the backend's own test runner.
set -eu
cd "$(dirname "$0")/../../.."
exec uv run --offline --locked --directory backend-api pytest -q -p no:cacheprovider \
  tests/unit/application/test_initiative_pr_check_pushed_head.py \
  tests/unit/infrastructure/test_github_pull_requests_compare_quoting.py
