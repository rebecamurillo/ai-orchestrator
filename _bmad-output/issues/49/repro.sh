#!/bin/sh
# Issue #49: a done story file whose frontmatter does not load must be a plan refusal.
# Run from the repository root. Exits non-zero while the defect exists.
cd backend-api || exit 2
exec uv run --frozen --offline pytest -q -p no:cacheprovider --no-cov \
  tests/unit/application/templates/test_plan_story_file_unparsable.py \
  tests/unit/application/test_spec_folder_story_frontmatter.py
