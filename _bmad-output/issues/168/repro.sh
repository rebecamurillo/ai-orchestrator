#!/bin/sh
# Issue #168: runs the four reproduction tests only, with the repository's own runner.
set -eu
cd "$(dirname "$0")/../../.."
exec uv run --locked --offline --directory backend-api pytest -q -p no:cacheprovider --no-cov \
  tests/unit/application/test_terminal_poll_cancelled_at_threshold.py \
  tests/unit/application/test_spend_read_time.py \
  tests/unit/application/test_start_signal_lock.py \
  tests/unit/application/test_worktree_gc_stale_copy.py
