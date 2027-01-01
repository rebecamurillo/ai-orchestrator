#!/bin/sh
# Issue #119: preflight's `what will run` line names the missing plan-required fields.
set -eu
exec uv run --locked --directory backend-api pytest -q -p no:cacheprovider --no-cov \
  tests/unit/application/test_preflight_missing_fields.py
