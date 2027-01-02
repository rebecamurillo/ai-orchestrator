"""`SubprocessGit.divergent_branch` against real git (#126).

Answers the checked-out branch only when it and the fetched `origin/{branch}` each hold a
commit the other lacks; `None` when ahead, level, behind, not held by the origin, or on a
detached `HEAD`. It never moves `HEAD` and fetches nothing.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

from orchestrator.infrastructure.git.subprocess_git import SubprocessGit

TOKEN = "ghp_0123456789abcdefghijklmnopqrstuvwxyz"
SHARED = "main"


@pytest.fixture(autouse=True)
def git_binary() -> str:
    found = shutil.which("git")
    if found is None:
        pytest.fail("git is not on PATH: this module drives the real adapter, so install it.")
    return found


def run_git(*arguments: str, cwd: Path) -> str:
    environment = {
        **os.environ,
        "GIT_AUTHOR_NAME": "t",
        "GIT_AUTHOR_EMAIL": "t@example.invalid",
        "GIT_COMMITTER_NAME": "t",
        "GIT_COMMITTER_EMAIL": "t@example.invalid",
    }
    return subprocess.run(  # fixed argv, no shell
        ["git", *arguments], cwd=cwd, env=environment, capture_output=True, text=True, check=True
    ).stdout


def commit_file(tree: Path, name: str) -> None:
    (tree / name).write_text(f"{name}\n")
    run_git("add", "--all", cwd=tree)
    run_git("commit", "--quiet", "--message", name, cwd=tree)


@pytest.fixture
def origin(tmp_path: Path) -> Path:
    bare = tmp_path / "origin.git"
    run_git("init", "--quiet", "--bare", str(bare), cwd=tmp_path)
    seed = tmp_path / "seed"
    seed.mkdir()
    run_git("init", "--quiet", f"--initial-branch={SHARED}", ".", cwd=seed)
    commit_file(seed, "README.md")
    run_git("push", "--quiet", f"file://{bare}", f"{SHARED}:{SHARED}", cwd=seed)
    run_git("symbolic-ref", "HEAD", f"refs/heads/{SHARED}", cwd=bare)
    return bare


@pytest.fixture
def git() -> SubprocessGit:
    return SubprocessGit(TOKEN)


@pytest.fixture
def worktree(git: SubprocessGit, origin: Path, tmp_path: Path) -> Path:
    base = tmp_path / "base"
    git.clone_base(f"file://{origin}", base)
    git.fetch_base(base, SHARED)
    path = tmp_path / "wt"
    git.worktree_add(base, path, SHARED, None)
    return path


def land_and_fetch(origin: Path, worktree: Path, tmp_path: Path) -> None:
    other = tmp_path / "other"
    run_git("clone", "--quiet", f"file://{origin}", "--branch", SHARED, str(other), cwd=tmp_path)
    commit_file(other, "landed.txt")
    run_git("push", "--quiet", "origin", SHARED, cwd=other)
    run_git("fetch", "--quiet", "origin", SHARED, cwd=worktree)


def test_a_diverged_branch_is_named_and_head_stays(
    git: SubprocessGit, worktree: Path, origin: Path, tmp_path: Path
) -> None:
    land_and_fetch(origin, worktree, tmp_path)
    commit_file(worktree, "local.txt")
    head = git.head_sha(worktree)

    assert git.divergent_branch(worktree) == SHARED
    assert git.head_sha(worktree) == head


def test_a_branch_only_ahead_is_not_diverged(git: SubprocessGit, worktree: Path) -> None:
    commit_file(worktree, "local.txt")
    assert git.divergent_branch(worktree) is None


def test_a_level_branch_is_not_diverged(git: SubprocessGit, worktree: Path) -> None:
    assert git.divergent_branch(worktree) is None


def test_a_branch_strictly_behind_is_not_diverged_and_is_not_moved(
    git: SubprocessGit, worktree: Path, origin: Path, tmp_path: Path
) -> None:
    land_and_fetch(origin, worktree, tmp_path)
    head = git.head_sha(worktree)

    assert git.divergent_branch(worktree) is None
    assert git.head_sha(worktree) == head


def test_a_branch_the_origin_does_not_hold_is_not_diverged(
    git: SubprocessGit, worktree: Path
) -> None:
    run_git("checkout", "--quiet", "-b", "fresh", cwd=worktree)
    commit_file(worktree, "local.txt")
    assert git.divergent_branch(worktree) is None


def test_a_detached_head_is_not_diverged(
    git: SubprocessGit, worktree: Path, origin: Path, tmp_path: Path
) -> None:
    land_and_fetch(origin, worktree, tmp_path)
    commit_file(worktree, "local.txt")
    run_git("checkout", "--quiet", "--detach", cwd=worktree)
    assert git.divergent_branch(worktree) is None
