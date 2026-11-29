"""No `install.sh` command prints the login token unless asked (issue #30, 2026-11-29).

`install`, `start` and `upgrade` end with a banner; it used to print `ORCHESTRATOR_TOKEN` in clear
text, so any captured output (a terminal log, a CI log, an agent's tool output) held the
credential. The banner now names `.env` and the command that reveals the key, and only
`./install.sh token --show` prints the value. Docker and curl are the shims of the sibling tests.
"""

from __future__ import annotations

import subprocess
from pathlib import Path

import pytest
from test_install_folder import _install, _run, needs_bash
from test_install_folder import folder as install_folder
from test_upgrade import Folder, _out, _upgrade
from test_upgrade import folder as upgrade_folder

__all__ = ["install_folder", "upgrade_folder"]

FolderAndEnv = tuple[Path, dict[str, str]]


@pytest.fixture
def folder(install_folder: FolderAndEnv) -> FolderAndEnv:
    return install_folder


def _token(env_file: Path) -> str:
    line = next(
        line for line in env_file.read_text().splitlines() if line.startswith("ORCHESTRATOR_TOKEN=")
    )
    return line.split("=", 1)[1].split()[0]


def _assert_banner_without_token(output: str, env_file: Path) -> None:
    token = _token(env_file)
    assert token and "change-me" not in token
    assert token not in output
    assert "ORCHESTRATOR_TOKEN" in output
    assert str(env_file) in output
    assert "token --show" in output
    assert "Login" in output


@needs_bash
def test_install_banner_names_the_env_file_and_not_the_token(folder: FolderAndEnv) -> None:
    path, _ = folder

    result = _install(folder)

    assert result.returncode == 0, result.stdout + result.stderr
    _assert_banner_without_token(result.stdout + result.stderr, path / ".env")


@needs_bash
def test_start_banner_does_not_print_the_token(folder: FolderAndEnv) -> None:
    path, env = folder
    assert _install(folder).returncode == 0

    result = _run("start", cwd=path, env=env)

    assert result.returncode == 0, result.stdout + result.stderr
    _assert_banner_without_token(result.stdout + result.stderr, path / ".env")


@needs_bash
def test_upgrade_banner_does_not_print_the_token(upgrade_folder: Folder) -> None:
    result = _upgrade(upgrade_folder)

    assert result.returncode == 0, _out(result)
    _assert_banner_without_token(_out(result), upgrade_folder.path / ".env")


@needs_bash
def test_the_env_command_prints_no_secret(folder: FolderAndEnv) -> None:
    path, env = folder

    result = _run("env", "--tag", "v9.9.9", "--yes", cwd=path, env=env)

    assert result.returncode == 0, result.stdout + result.stderr
    assert _token(path / ".env") not in result.stdout + result.stderr


@needs_bash
def test_token_without_show_names_where_it_is_and_prints_nothing_secret(
    folder: FolderAndEnv,
) -> None:
    path, env = folder
    assert _install(folder).returncode == 0

    result = _run("token", cwd=path, env=env)

    assert result.returncode == 0, result.stdout + result.stderr
    output = result.stdout + result.stderr
    assert _token(path / ".env") not in output
    assert "ORCHESTRATOR_TOKEN" in output
    assert str(path / ".env") in output
    assert "token --show" in output


@needs_bash
def test_token_show_prints_only_the_value(folder: FolderAndEnv) -> None:
    path, env = folder
    assert _install(folder).returncode == 0

    result = _run("token", "--show", cwd=path, env=env)

    assert result.returncode == 0, result.stdout + result.stderr
    assert result.stdout == _token(path / ".env") + "\n"


@needs_bash
def test_token_refuses_without_an_env_file(folder: FolderAndEnv) -> None:
    path, env = folder

    result = _run("token", "--show", cwd=path, env=env)

    assert result.returncode != 0
    assert ".env" in result.stderr


@needs_bash
def test_show_is_only_for_token(folder: FolderAndEnv) -> None:
    path, env = folder

    result = _run("status", "--show", cwd=path, env=env)

    assert result.returncode != 0
    assert "--show" in result.stderr


@needs_bash
def test_help_names_the_token_command(folder: FolderAndEnv) -> None:
    path, env = folder

    result: subprocess.CompletedProcess[str] = _run("--help", cwd=path, env=env)

    assert result.returncode == 0, result.stderr
    assert "token [--show]" in result.stdout
