"""`Workspace.is_file`: whether a path names a regular file, asked without reading it and
without following a link (issue #71, review of PR #149). A consult approval of a file outside
the frozen set is checked this way: a link is refused, a directory is not a file, and a large
or unreadable file is never opened.

The real adapter and the shared fake are asserted side by side, as `mtime` is.
"""

from __future__ import annotations

import os
from pathlib import Path

import pytest

from orchestrator.domain.ports.workspace import Workspace, WorkspaceError
from orchestrator.infrastructure.workspace.fs import FsWorkspace
from tests.unit.fakes.workspace import FakeWorkspace


def test_the_port_declares_it() -> None:
    assert hasattr(Workspace, "is_file")


def test_the_real_workspace_answers_a_regular_file(tmp_path: Path) -> None:
    (tmp_path / "tests").mkdir()
    (tmp_path / "tests" / "old.py").write_text("x")

    assert FsWorkspace(str(tmp_path)).is_file("tests/old.py") is True


def test_the_real_workspace_answers_an_unreadable_file_without_opening_it(tmp_path: Path) -> None:
    secret = tmp_path / "old.py"
    secret.write_text("x")
    secret.chmod(0)
    try:
        assert FsWorkspace(str(tmp_path)).is_file("old.py") is True
    finally:
        secret.chmod(0o600)


def test_the_real_workspace_refuses_a_link_to_a_regular_file(tmp_path: Path) -> None:
    (tmp_path / "target.py").write_text("x")
    os.symlink(tmp_path / "target.py", tmp_path / "old.py")

    assert FsWorkspace(str(tmp_path)).is_file("old.py") is False


def test_the_real_workspace_refuses_a_directory_and_a_missing_path(tmp_path: Path) -> None:
    (tmp_path / "tests").mkdir()
    workspace = FsWorkspace(str(tmp_path))

    assert workspace.is_file("tests") is False
    assert workspace.is_file("tests/none.py") is False


def test_the_real_workspace_refuses_a_path_leaving_its_root(tmp_path: Path) -> None:
    with pytest.raises(WorkspaceError):
        FsWorkspace(str(tmp_path)).is_file("../old.py")


def test_the_fake_answers_the_same_questions() -> None:
    workspace = FakeWorkspace(files={"tests/old.py": "x", "tests/sub/a.py": "y", "l.py": "z"})
    workspace.links.add("l.py")

    assert workspace.is_file("tests/old.py") is True
    assert workspace.is_file("l.py") is False
    assert workspace.is_file("tests/sub") is False
    assert workspace.is_file("tests/none.py") is False
    with pytest.raises(WorkspaceError):
        workspace.is_file("../old.py")
