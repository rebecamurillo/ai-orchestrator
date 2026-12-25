"""Garden (`dashboard/`) is a third component the repository's own gates cover.

`make install`, `make lint`, `make test` and `make openapi` run Garden's steps after
web-client's, and CI's `lint` and `unit` jobs install it the same way (orchestrator-garden-
dashboard story 2.1; ARCHITECTURE.md G-4, G-7). The recipes are read through `make -n`, as the
frozen modules read them, so a dropped dashboard line fails here rather than letting Garden
ship ungated.
"""

from __future__ import annotations

import shutil
from typing import Any

import pytest
import yaml

from tests.unit.conftest import REPO_ROOT
from tests.unit.test_ci_workflow import run_script
from tests.unit.test_gitignore import _is_ignored
from tests.unit.test_makefile import _make
from tests.unit.test_makefile_web_client import pnpm_invocations

pytestmark = pytest.mark.skipif(shutil.which("make") is None, reason="make not on PATH")

INSTALL_SH = REPO_ROOT / "scripts" / "install.sh"
WORKFLOW = REPO_ROOT / ".github" / "workflows" / "ci.yml"
DASHBOARD_INSTALL = "pnpm --dir dashboard install --frozen-lockfile"
WEB_CLIENT_INSTALL = "pnpm --dir web-client install --frozen-lockfile"


def _recipe(target: str) -> list[str]:
    result = _make("-n", target)

    assert result.returncode == 0, result.stdout + result.stderr
    return pnpm_invocations(result.stdout)


def _index(lines: list[str], *fragments: str) -> int:
    for at, line in enumerate(lines):
        if all(fragment in line for fragment in fragments):
            return at
    pytest.fail(f"no line holds {fragments!r} in {lines!r}")


def _last_web_client(lines: list[str]) -> int:
    return max(at for at, line in enumerate(lines) if "--dir web-client" in line)


def test_lint_checks_the_dashboard_contract_and_runs_its_lint_after_web_client() -> None:
    lines = _recipe("lint")

    check = _index(lines, "--dir dashboard", "run gen:api", "-- --check")
    lint = _index(lines, "--dir dashboard", "run lint")
    assert _last_web_client(lines) < check < lint


def test_test_runs_the_dashboard_suite_after_web_client() -> None:
    lines = _recipe("test")

    assert _last_web_client(lines) < _index(lines, "--dir dashboard", "run test")


def test_openapi_regenerates_the_dashboard_schema_after_web_client() -> None:
    lines = _recipe("openapi")

    at = _index(lines, "--dir dashboard", "run gen:api")
    assert "--check" not in lines[at]
    assert _last_web_client(lines) < at


def test_the_installer_installs_dashboard_from_its_lockfile_after_web_client() -> None:
    body = INSTALL_SH.read_text()

    assert DASHBOARD_INSTALL in body
    assert body.index(WEB_CLIENT_INSTALL) < body.index(DASHBOARD_INSTALL)
    assert "pnpm --dir dashboard install\n" not in body


def test_the_installer_check_reports_the_dashboard_tree() -> None:
    assert "dashboard/node_modules" in INSTALL_SH.read_text()


@pytest.mark.parametrize(
    "path",
    [
        "dashboard/node_modules/x",
        "dashboard/dist/server/entry.mjs",
        "dashboard/.astro/types.d.ts",
        "dashboard/coverage/coverage-summary.json",
        "dashboard/data/instances.json",
    ],
)
def test_the_dashboard_generated_trees_are_ignored(path: str) -> None:
    assert _is_ignored(path)


def test_the_dashboard_env_contract_stays_tracked() -> None:
    assert not _is_ignored("dashboard/.env.example")


@pytest.fixture(scope="module")
def jobs() -> dict[str, Any]:
    document = yaml.safe_load(WORKFLOW.read_text())
    assert isinstance(document, dict)
    return dict(document["jobs"])


@pytest.mark.parametrize("job", ["lint", "unit"])
def test_ci_installs_dashboard_beside_web_client(job: str, jobs: dict[str, Any]) -> None:
    script = run_script(jobs[job])

    assert DASHBOARD_INSTALL in script
    assert script.index(WEB_CLIENT_INSTALL) < script.index(DASHBOARD_INSTALL)
