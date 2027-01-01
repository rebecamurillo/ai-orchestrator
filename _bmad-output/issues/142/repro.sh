#!/bin/sh
# Reproduces issue #142: a dirty worktree no running Run holds must be kept in a `wip:`
# commit and reused by `git.worktree`, not refused. Run from the repository root.
set -eu
exec uv run --offline --locked --directory backend-api \
  pytest tests/unit/test_git_worktree_leftover.py -q -p no:cacheprovider
