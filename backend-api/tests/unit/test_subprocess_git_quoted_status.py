"""What real `git status --porcelain` answers for a folder whose name holds a space, read by
the rule's own parser (issue #130, 2026-12-31; AD-17).

The adapter's command is not what is wrong — git C-quotes such a path whatever
`core.quotePath` says — so this pins the input the parsers receive, against real `git`, and
asserts the parsed path is the one on disk.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

from orchestrator.application.rules import protected_paths
from orchestrator.domain.ports.git import Change
from orchestrator.infrastructure.git.subprocess_git import SubprocessGit

TOKEN = "ghp_0123456789abcdefghijklmnopqrstuvwxyz"
BRANCH = "main"
ANCHOR = "my dir/AGENTS.md"


@pytest.fixture(autouse=True)
def git_binary() -> str:
    """`git` is a requirement of this suite, not a condition on running it (AD-18)."""
    found = shutil.which("git")
    if found is None:
        pytest.fail("git is not on PATH: this module drives the real adapter, so install it.")
    return found


def run_git(*arguments: str, cwd: Path) -> str:
    """Set up a fixture repository. The adapter is what is under test, not this."""
    environment = {
        **os.environ,
        "GIT_AUTHOR_NAME": "e2e",
        "GIT_AUTHOR_EMAIL": "e2e@example.invalid",
        "GIT_COMMITTER_NAME": "e2e",
        "GIT_COMMITTER_EMAIL": "e2e@example.invalid",
    }
    return subprocess.run(  # fixed argv, no shell
        ["git", *arguments], cwd=cwd, env=environment, capture_output=True, text=True, check=True
    ).stdout


@pytest.fixture
def worktree(tmp_path: Path) -> Path:
    """A worktree of a one-commit repository, made the way `git.worktree` makes one."""
    origin = tmp_path / "origin"
    origin.mkdir()
    run_git("init", "--quiet", f"--initial-branch={BRANCH}", ".", cwd=origin)
    (origin / "README.md").write_text("seed\n")
    run_git("add", "--all", cwd=origin)
    run_git("commit", "--quiet", "--message", "seed", cwd=origin)
    git = SubprocessGit(TOKEN)
    base = tmp_path / "work" / "base"
    git.clone_base(f"file://{origin}", base)
    git.fetch_base(base, BRANCH)
    path = tmp_path / "work" / "wt" / "feature"
    git.worktree_add(base, path, "feature", f"origin/{BRANCH}")
    (path / "my dir").mkdir()
    (path / ANCHOR).write_text("# agents\n")
    return path


def test_an_untracked_agents_file_in_a_spaced_folder_is_read_as_its_real_path(
    worktree: Path,
) -> None:
    status = SubprocessGit(TOKEN).status(worktree)

    assert Change(path=ANCHOR, kind="added") in protected_paths.uncommitted(status)


def test_a_staged_agents_file_in_a_spaced_folder_is_read_as_its_real_path(
    worktree: Path,
) -> None:
    git = SubprocessGit(TOKEN)
    git.stage(worktree)

    status = git.status(worktree, ignore_submodules=True)

    assert Change(path=ANCHOR, kind="added") in protected_paths.uncommitted(status)
