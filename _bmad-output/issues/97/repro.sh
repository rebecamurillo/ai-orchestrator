#!/bin/sh
# Issue #97: a remainder under one cent must dispatch nothing and stop on the budget rule.
cd "$(dirname "$0")/../../../backend-api" || exit 2
exec uv run --offline pytest -q -p no:cacheprovider --no-cov \
  tests/unit/application/steps/test_agent_spent_budget.py \
  tests/unit/application/test_session_sub_cent_refusals.py \
  tests/unit/application/test_consult_sub_cent_budget.py
