#!/bin/sh
# Issue #108: git.worktree, git.sync, git.push and git.merge name a git timeout in their reason.
# Exits non-zero while the defect exists, zero once it is fixed.
exec uv run --locked --directory backend-api pytest -q -p no:cacheprovider tests/unit/test_git_kinds_timeout.py
