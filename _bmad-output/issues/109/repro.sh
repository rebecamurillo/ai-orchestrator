#!/bin/sh
# Issue #109: a conversation step closed in an earlier round reads `skipped` on the initiative page.
# Run from the repository root. Exits non-zero while the defect exists.
set -eu
exec uv run --locked --offline --no-sync --directory backend-api \
  pytest -q -p no:cacheprovider --no-cov \
  tests/unit/application/test_initiative_step_closed_in_earlier_round.py
