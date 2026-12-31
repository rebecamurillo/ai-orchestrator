#!/bin/sh
# Issue #2: an AD-17 accept must hold for the frame of the row it answered.
# Run from the repository root. Exits non-zero while the defect exists.
set -eu
cd backend-api
exec uv run --locked --offline pytest -q -p no:cacheprovider tests/unit/application/test_accept_scoped_to_frame.py
