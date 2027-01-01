#!/bin/sh
# Issue #146: the DEFECTS counter counts carry-over, nit and fenced bullets, and gives 0 instead of null.
set -eu
cd "$(dirname "$0")/../../.."
exec uv run --locked --offline --directory backend-api pytest -q -p no:cacheprovider --no-cov \
    tests/unit/application/rules/test_initiative_defect_count.py
