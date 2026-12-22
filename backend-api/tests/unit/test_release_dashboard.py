"""release.yml publishes Garden's image beside the orchestrator's two.

Story 2.7 (orchestrator-garden-dashboard), owner decisions R3 and R4, 2026-12-21: Garden
releases with the orchestrator's number as `ghcr.io/rebecamurillo/ai-orchestrator/dashboard`.
"""

from __future__ import annotations

from typing import Any

import yaml

from tests.unit.conftest import REPO_ROOT

RELEASE = REPO_ROOT / ".github" / "workflows" / "release.yml"


def _jobs() -> dict[str, Any]:
    jobs: dict[str, Any] = yaml.safe_load(RELEASE.read_text())["jobs"]
    return jobs


def test_the_dashboard_builds_for_both_architectures_from_its_own_context() -> None:
    entries = [
        entry
        for entry in _jobs()["build"]["strategy"]["matrix"]["include"]
        if entry["component"] == "dashboard"
    ]

    assert sorted(entry["arch"] for entry in entries) == ["amd64", "arm64"]
    for entry in entries:
        assert entry["context"] == "./dashboard"
        assert entry["dockerfile"] == "./dashboard/Dockerfile"
        assert (REPO_ROOT / entry["dockerfile"]).is_file()


def test_merge_publishes_the_dashboard() -> None:
    jobs = _jobs()
    include = jobs["build"]["strategy"]["matrix"]["include"]
    built = {(entry["component"], entry["arch"]) for entry in include}

    assert {("dashboard", "amd64"), ("dashboard", "arm64")} <= built
    components = jobs["merge"]["strategy"]["matrix"]["component"]
    assert set(components) >= {"backend-api", "web-client", "dashboard"}
