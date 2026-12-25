"""`walker_deps` wires the `GitHub` port the issue and pull-request kinds act through, and
importing `startup` registers their executors (owner request 2026-12-25).

Without the port each of the three kinds raises, which the registry turns into an `internal`
park on every Run that reaches one; without the import, a `misconfigured · no executor` park.
Built the way `test_dbos_startup_gateway.py` is.
"""

from __future__ import annotations

from typing import Any

import pytest

from orchestrator.application.steps.registry import executor_for
from orchestrator.infrastructure.db.run_status import DbRunStatus
from orchestrator.infrastructure.dbos.startup import walker_deps
from orchestrator.infrastructure.github import GitHubRest
from orchestrator.infrastructure.settings import Settings
from tests.unit.fakes.git import FakeGit


def sessions() -> Any:
    def factory() -> Any:  # pragma: no cover — never called: nothing here opens a session
        raise AssertionError("no session is opened while the deps are built")

    return factory


def test_the_walker_is_handed_the_github_port(env: dict[str, str]) -> None:
    ports = walker_deps(Settings(), sessions(), FakeGit()).step_ports

    assert isinstance(ports.github, GitHubRest)
    assert env["GITHUB_TOKEN"] not in repr(ports.github)
    assert isinstance(ports.run_status, DbRunStatus)


@pytest.mark.parametrize("kind", ["issue.read", "pr.open", "pr.merge"])
def test_the_three_kinds_have_executors(kind: str) -> None:
    assert executor_for(kind) is not None
