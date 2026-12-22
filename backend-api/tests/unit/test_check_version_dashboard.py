"""`scripts/check_version.py` — Garden's manifest joins the version set.

Story 2.7 (orchestrator-garden-dashboard), owner decision R3 / BR-11, 2026-12-21: Garden
releases with the orchestrator's number, so `dashboard/package.json` drifting from `VERSION`
fails `make lint` exactly as the other manifests do.
"""

from __future__ import annotations

import json
from pathlib import Path

import pytest
from check_version import (
    DASHBOARD_PACKAGE_JSON,
    KIT_MANIFEST,
    PACKAGE_JSON,
    PLUGIN_JSON,
    PYPROJECT,
    compare,
    main,
)


def _write(root: Path, relative: str, text: str) -> None:
    path = root / relative
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text)


@pytest.fixture
def scratch(tmp_path: Path) -> Path:
    _write(tmp_path, "VERSION", "3.1.0-beta.2\n")
    _write(tmp_path, PYPROJECT, '[project]\nname = "orchestrator"\nversion = "3.1.0-beta.2"\n')
    _write(tmp_path, PACKAGE_JSON, json.dumps({"name": "web-client", "version": "3.1.0-beta.2"}))
    _write(
        tmp_path,
        DASHBOARD_PACKAGE_JSON,
        json.dumps({"name": "dashboard", "version": "3.1.0-beta.2"}),
    )
    _write(tmp_path, PLUGIN_JSON, json.dumps({"name": "orchestrator", "version": "3.1.0-beta.2"}))
    _write(tmp_path, KIT_MANIFEST, json.dumps({"kit_version": "3.1.0-beta.2", "skills": []}))
    return tmp_path


def test_the_dashboard_manifest_is_dashboard_package_json() -> None:
    assert DASHBOARD_PACKAGE_JSON == "dashboard/package.json"


def test_a_tree_at_one_version_passes_and_names_the_dashboard(
    scratch: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    assert main(["--root", str(scratch)]) == 0
    assert DASHBOARD_PACKAGE_JSON in capsys.readouterr().out


def test_a_drifted_dashboard_manifest_fails_and_is_named(
    scratch: Path, capsys: pytest.CaptureFixture[str]
) -> None:
    _write(scratch, DASHBOARD_PACKAGE_JSON, json.dumps({"name": "dashboard", "version": "0.1.0"}))

    assert main(["--root", str(scratch)]) == 1
    err = capsys.readouterr().err
    assert DASHBOARD_PACKAGE_JSON in err
    assert "'0.1.0'" in err
    assert "3.1.0-beta.2" in err


def test_a_missing_dashboard_manifest_is_drift(scratch: Path) -> None:
    (scratch / DASHBOARD_PACKAGE_JSON).unlink()

    drift = compare(scratch)

    assert len(drift) == 1
    assert drift[0].startswith(f"{DASHBOARD_PACKAGE_JSON}: None")
