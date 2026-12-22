"""The `e2e-garden` gate: Garden's demo flows in a real browser against stub instances.

Story 3.10 of orchestrator-garden-dashboard (SPEC CAP-7; ARCHITECTURE.md G-7, G-8, § 7). The
target is a CI gate, not a Run command (G-8): it installs Playwright's Chromium for dashboard,
builds Garden, then runs the demo spec on its own ports, which never collide with the
operator's running services (hard rule 9).
"""

from __future__ import annotations

import shutil
from typing import Any

import pytest
import yaml

from tests.unit.conftest import REPO_ROOT
from tests.unit.test_makefile import PENDING_TARGETS, _make
from tests.unit.test_makefile_web_client import pnpm_invocations

pytestmark = pytest.mark.skipif(shutil.which("make") is None, reason="make not on PATH")

MAKEFILE = REPO_ROOT / "Makefile"
WORKFLOW = REPO_ROOT / ".github" / "workflows" / "ci.yml"
DASHBOARD = REPO_ROOT / "dashboard"
TARGET = "e2e-garden"
FORBIDDEN_PORTS = ("4321", "4322", "4340", "4396", "4398", "8000", "8010")


def _recipe(*overrides: str) -> str:
    result = _make("-n", TARGET, *overrides)

    assert result.returncode == 0, result.stdout + result.stderr
    return result.stdout


@pytest.fixture(scope="module")
def jobs() -> dict[str, Any]:
    document = yaml.safe_load(WORKFLOW.read_text())
    assert isinstance(document, dict)
    return document["jobs"]


def _run_script(job: dict[str, Any]) -> str:
    return "\n".join(step.get("run", "") for step in job["steps"])


def test_the_target_is_declared_phony() -> None:
    phony = next(line for line in MAKEFILE.read_text().splitlines() if line.startswith(".PHONY:"))

    assert TARGET in phony.split()


def test_the_target_is_not_pending() -> None:
    assert TARGET not in PENDING_TARGETS
    assert "not available until story" not in _recipe()


def test_the_recipe_installs_the_browser_then_builds_then_runs_playwright() -> None:
    recipe = _recipe()
    install = recipe.find("playwright install chromium")
    build = recipe.find(" build")
    run = recipe.find("playwright test")

    assert install != -1, recipe
    assert build != -1, recipe
    assert run != -1, recipe
    assert install < build < run, recipe


def test_every_pnpm_line_runs_the_dashboard_package() -> None:
    lines = pnpm_invocations(_recipe())

    assert lines, _recipe()
    for line in lines:
        assert "--dir dashboard" in line, line


def test_the_recipe_runs_the_demo_spec_on_its_own_ports() -> None:
    recipe = _recipe()

    assert "tests/e2e/demo.spec.ts" in recipe
    assert "GARDEN_E2E_PORT=4391" in recipe
    assert "GARDEN_E2E_STUB_PORT=4392" in recipe


def test_the_ports_are_overridable() -> None:
    recipe = _recipe("GARDEN_E2E_PORT=4500", "GARDEN_E2E_STUB_PORT=4501")

    assert "GARDEN_E2E_PORT=4500" in recipe
    assert "GARDEN_E2E_STUB_PORT=4501" in recipe


@pytest.mark.parametrize("port", FORBIDDEN_PORTS)
def test_the_recipe_binds_none_of_the_reserved_ports(port: str) -> None:
    assert port not in _recipe()


def test_the_recipe_does_not_run_a_python_suite_instead() -> None:
    assert "pytest" not in _recipe()


def test_the_job_runs_the_gate_after_e2e_ui_and_before_images(jobs: dict[str, Any]) -> None:
    order = list(jobs)

    assert TARGET in order
    assert order.index("e2e-ui") < order.index(TARGET) < order.index("images")
    assert jobs[TARGET]["needs"] == "e2e-ui"
    assert jobs["images"]["needs"] == TARGET


def test_the_job_installs_the_browser_and_runs_make(jobs: dict[str, Any]) -> None:
    script = _run_script(jobs[TARGET])

    assert "make e2e-garden" in script
    assert "playwright install" in script


def test_the_playwright_config_drives_the_stub_instances_in_software_webgl() -> None:
    config = (DASHBOARD / "playwright.config.ts").read_text()

    assert "stub-instances.mjs" in config
    assert "--use-angle=swiftshader" in config
    assert "workers: 1" in config


def test_the_demo_spec_exists() -> None:
    assert (DASHBOARD / "tests" / "e2e" / "demo.spec.ts").is_file()
