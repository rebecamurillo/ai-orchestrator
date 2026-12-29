#!/bin/sh
# Issue #5: an attach row's worktree is not brought to its origin head.
# Runs from the repository root; exits non-zero while the defect exists.
set -e
exec uv run --locked --offline --directory backend-api \
  pytest tests/unit/test_git_worktree_attach_catch_up.py -q -p no:cacheprovider --no-cov
