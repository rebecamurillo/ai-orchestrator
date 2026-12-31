#!/bin/sh
# Issue #120: AD-17 anchors for `agent` and `git.commit` rows outside a loop.
# Run from the repository root. Exits non-zero while the defect exists.
set -eu
cd backend-api
exec uv run --offline --no-sync pytest -q -p no:cacheprovider tests/unit/application/test_anchors_outside_a_loop.py
