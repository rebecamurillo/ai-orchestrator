#!/bin/sh
# Issue #130: a porcelain path git C-quoted is read with its quotes on. Run from the repo root.
set -eu
cd backend-api
exec uv run --locked pytest -q -p no:cacheprovider \
    tests/unit/application/rules/test_porcelain_quoted_paths.py \
    tests/unit/test_subprocess_git_quoted_status.py
