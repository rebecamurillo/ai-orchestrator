#!/bin/sh
# Issue #172: runs only the reproduction tests, with the repository's own runner (make test's pytest).
set -e
cd "$(dirname "$0")/../../.."
exec uv run --locked --offline --directory backend-api pytest -q -p no:cacheprovider \
  tests/unit/application/test_terminal_poll_end_sha_under_lock.py \
  tests/unit/application/test_spend_read_time_after_call.py
