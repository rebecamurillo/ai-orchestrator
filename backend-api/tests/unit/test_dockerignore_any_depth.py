"""Generated trees are excluded at any depth from the backend image's build context (issue #158).

A `.dockerignore` pattern without a `**/` prefix matches at the root of the context only.
`make test` creates `backend-api/.venv` in a worktree; `COPY backend-api/ ./` would carry it
into the image over the image's own environment, and the backend would exit 127 at `alembic`.
"""

from __future__ import annotations

import pytest

from tests.unit.conftest import REPO_ROOT

DOCKERIGNORE = REPO_ROOT / ".dockerignore"

GENERATED_TREES = (
    "node_modules",
    "dist",
    ".astro",
    ".venv",
    "__pycache__",
    "*.py[cod]",
    ".pytest_cache",
    ".mypy_cache",
    ".ruff_cache",
    ".import_linter_cache",
    ".hypothesis",
    "htmlcov",
    ".coverage",
    ".coverage.*",
    "coverage.xml",
    "test-results",
    "playwright-report",
    ".DS_Store",
)


def patterns() -> set[str]:
    lines = (line.strip() for line in DOCKERIGNORE.read_text().splitlines())
    return {line for line in lines if line and not line.startswith("#")}


@pytest.mark.parametrize("name", GENERATED_TREES)
def test_a_generated_tree_is_excluded_at_any_depth(name: str) -> None:
    assert f"**/{name}" in patterns(), f"{name} is excluded at the root of the context only"
