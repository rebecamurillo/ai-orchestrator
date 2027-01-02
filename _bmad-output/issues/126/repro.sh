#!/bin/sh
# Issue #126: a git.merge row on a branch left diverged by its catch-up logs no "diverged" line.
# Runs only the reproduction tests, with the repository's own backend test runner.
cd "$(dirname "$0")/../../../backend-api" || exit 2
exec uv run --locked pytest tests/unit/test_git_merge_diverged_log.py -q -p no:cacheprovider --no-cov
