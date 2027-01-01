#!/bin/sh
# Issue #143: a cancel committed during an agent attempt must survive the walker's spend write.
set -eu
cd "$(dirname "$0")/../../.."
exec uv run --locked --directory backend-api pytest -q -p no:cacheprovider \
  tests/unit/application/steps/test_agent_tail_spend_keeps_cancel.py
