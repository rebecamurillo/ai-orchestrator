#!/bin/sh
# Issue #157: the Run's Project variable values are not redacted from read-back logs or
# tier-2 output. Fails while the defect exists; passes once it is fixed.
cd "$(dirname "$0")/../../../backend-api" || exit 2
exec uv run --locked pytest -q -p no:cacheprovider \
  tests/unit/test_log_redaction_project_values.py \
  tests/unit/application/analysis/test_tier2_project_redaction.py
