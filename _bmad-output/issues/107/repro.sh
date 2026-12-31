#!/bin/sh
# Issue #107: the signal POST response lists the same admitted_signals as a read of the Run.
set -eu
exec uv run --locked --offline --directory backend-api pytest -q -p no:cacheprovider \
  tests/unit/test_signal_response_admitted.py
