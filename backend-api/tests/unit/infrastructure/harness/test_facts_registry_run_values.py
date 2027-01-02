"""Every composition root that stores facts builds the extractors with the Run's Project
values (issue #163; AD-34).

`build_log_facts(settings)` alone redacts the instance credentials only, a default that is
safe in a test and wrong in production, so this module holds each root to the two-argument
call, as `test_log_redaction_project_values.py` holds the log readers (#157).
"""

from __future__ import annotations

import ast
from pathlib import Path

import pytest
from tests.unit.conftest import REPO_ROOT

SRC = REPO_ROOT / "backend-api" / "src" / "orchestrator"

#: The roots that build the extractor registry.
ROOTS = (
    SRC / "infrastructure" / "dbos" / "startup.py",
    SRC / "infrastructure" / "facts_jobs.py",
    SRC / "api" / "providers_step_drawer.py",
)


def _builds(node: ast.AST) -> bool:
    return (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id == "build_log_facts"
    )


@pytest.mark.parametrize("root", ROOTS, ids=lambda p: p.name)
def test_the_composition_root_hands_the_extractors_the_runs_project_values(root: Path) -> None:
    calls = [node for node in ast.walk(ast.parse(root.read_text())) if _builds(node)]

    assert calls, f"{root.name} builds no extractor registry"
    assert [ast.unparse(c) for c in calls] == [
        "build_log_facts(settings, project_log_values(session_factory, settings))"
    ] * len(calls)
