#!/bin/sh
# Reproduces issue #145: three Run writers that overwrite a concurrent signal or hold the
# Run's lock across Gateway calls. Run from the repository root.
cd "$(dirname "$0")/../../../backend-api" || exit 2
exec uv run --offline --locked pytest -q -p no:cacheprovider --no-cov \
  tests/unit/application/test_dependency_park_locked.py \
  tests/unit/application/test_spend_reread_lock.py \
  tests/unit/application/test_terminal_poll_stale_run.py
