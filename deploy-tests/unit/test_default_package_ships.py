"""The default initiative package (`deploy/package/`) reaches an installed machine (Operator
request 2026-12-20: a default package ships with the release).

`kit bootstrap` tars the image's `/app/deploy`, which is the repository's `deploy/`, and
`make bundle` copies the same tracked tree; both write `product-files.json`. What is pinned
here is that every file of the folder is a product file of the manifest and travels in the
offline bundle — never the folder's content (hard rule 6).
"""

from __future__ import annotations

import json
import shutil
import subprocess
import sys
import tarfile
from pathlib import Path

import pytest

from tests.unit.conftest import REPO_ROOT

DEPLOY = REPO_ROOT / "deploy"
PACKAGE = DEPLOY / "package"
GENERATOR = REPO_ROOT / "scripts" / "product_manifest.py"
BUNDLE = REPO_ROOT / "scripts" / "bundle.sh"

needs_bash = pytest.mark.skipif(shutil.which("bash") is None, reason="bash not on PATH")
needs_git = pytest.mark.skipif(shutil.which("git") is None, reason="git not on PATH")


def _package_paths() -> set[str]:
    return {p.relative_to(DEPLOY).as_posix() for p in PACKAGE.rglob("*") if p.is_file()}


def test_the_folder_holds_a_package_file() -> None:
    assert (PACKAGE / "package.yaml").is_file()


def test_every_file_of_the_folder_is_a_product_file_of_the_manifest() -> None:
    result = subprocess.run(
        [sys.executable, "-I", str(GENERATOR), str(DEPLOY), str(REPO_ROOT / "VERSION")],
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stderr
    roles = {e["path"]: e["role"] for e in json.loads(result.stdout)["files"]}

    paths = _package_paths()
    assert paths
    assert {roles.get(path) for path in paths} == {"product"}


@needs_bash
@needs_git
def test_the_offline_bundle_carries_every_file_of_the_folder(tmp_path: Path) -> None:
    result = subprocess.run(
        ["bash", str(BUNDLE), "v0.0.0", str(tmp_path)],
        cwd=REPO_ROOT,
        capture_output=True,
        text=True,
        check=False,
    )
    assert result.returncode == 0, result.stdout + result.stderr

    with tarfile.open(tmp_path / "ai-orchestrator-deploy-v0.0.0.tar.gz") as tar:
        names = {member.name for member in tar.getmembers()}
    root = "ai-orchestrator-deploy-v0.0.0/"
    assert {root + path for path in _package_paths()} <= names
