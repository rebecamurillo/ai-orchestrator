#!/bin/sh
# Issue #163: agent-written text other than the step log is stored without the Run's
# Project values redacted. Runs only the reproduction tests; non-zero while the defect exists.
set -eu
exec uv run --locked --offline --directory backend-api pytest -q \
  tests/unit/infrastructure/harness/test_facts_project_redaction.py \
  tests/unit/application/test_session_turn_reply_redaction.py \
  tests/unit/application/steps/test_agent_park_reason_project_redaction.py
