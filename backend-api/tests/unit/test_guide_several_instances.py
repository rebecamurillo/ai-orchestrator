"""The several-instances host page: structure and required names only (story 1.3, 2026-12-21)."""

from __future__ import annotations

import json
from pathlib import Path

from check_guide import HOST_LINE, parse_page

from orchestrator.tools import build_guide
from tests.unit.conftest import REPO_ROOT

PAGE = REPO_ROOT / "guide" / "host" / "several-instances.md"
REQUIRED_NAMES = (
    "COMPOSE_PROJECT_NAME",
    "BACKEND_API_PORT",
    "WEB_CLIENT_PORT",
    "ORCHESTRATOR_INSTANCE_NAME",
    "ORCHESTRATOR_READ_TOKEN",
    "Add and read",
)


def test_front_matter_and_host_line() -> None:
    meta, body, error = parse_page(PAGE.read_text())
    assert meta == {
        "title": "Several instances on one machine",
        "kind": "procedure",
        "audience": "host",
    }, error
    first = next(line for line in body.split("\n") if line.strip())
    assert first == HOST_LINE


def test_required_topics() -> None:
    text = PAGE.read_text()
    for name in REQUIRED_NAMES:
        assert name in text, name


def test_generated_index_lists_the_page(tmp_path: Path) -> None:
    out = tmp_path / "guide-build"
    code = build_guide.main(
        [
            "--source",
            str(REPO_ROOT / "guide"),
            "--out",
            str(out),
            "--version-file",
            str(REPO_ROOT / "VERSION"),
        ]
    )
    assert code == 0
    pages = json.loads((out / "guide-index.json").read_text())["pages"]
    assert {
        "id": "host/several-instances",
        "title": "Several instances on one machine",
        "kind": "procedure",
        "audience": "host",
    } in pages
