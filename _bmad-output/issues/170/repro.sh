#!/bin/sh
# Issue #170 item 2: the spec-gate verdict keeps the Run's Project values.
# Fails while the defect exists; passes once the verdict is redacted.
set -eu
cd "$(dirname "$0")/../../.."
exec uv run --locked --offline --directory backend-api \
  pytest tests/unit/application/steps/test_agent_tail_verdict_redaction.py -q -p no:cacheprovider
