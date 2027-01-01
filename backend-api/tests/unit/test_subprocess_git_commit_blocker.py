"""`infrastructure/git/commit_blocker.py` against real `git` (issue #142, review of PR #155).

What only a real process settles: that a rebase stopped in a *linked* worktree is found —
its `rebase-merge` folder lives in the base clone's `worktrees/{name}/`, not under the
worktree's `.git`, which is a file — and that a cherry-pick in progress on the branch is not
a blocker, since the commit that keeps the leftover completes it there.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

from orchestrator.domain.ports.git_commit_blocker import (
    DETACHED_HEAD,
    REBASE_IN_PROGRESS,
    CommitBlockers,
)
from orchestrator.infrastructure.git.commit_blocker import REBASE_FOLDERS
from orchestrator.infrastructure.git.subprocess_git import SubprocessGit

TOKEN = "ghp_0123456789abcdefghijklmnopqrstuvwxyz"
SHARED = "shared.txt"


def run_git(*arguments: str, cwd: Path, check: bool = True) -> None:
    environment = {
        **os.environ,
        "GIT_AUTHOR_NAME": "e2e",
        "GIT_AUTHOR_EMAIL": "e2e@example.invalid",
        "GIT_COMMITTER_NAME": "e2e",
        "GIT_COMMITTER_EMAIL": "e2e@example.invalid",
        "GIT_EDITOR": "true",
    }
    subprocess.run(  # fixed argv, no shell
        ["git", *arguments], cwd=cwd, env=environment, capture_output=True, check=check
    )


def commit(tree: Path, text: str) -> None:
    (tree / SHARED).write_text(text)
    run_git("add", "--all", cwd=tree)
    run_git("commit", "--quiet", "--message", text, cwd=tree)


@pytest.fixture(autouse=True)
def git_binary() -> str:
    found = shutil.which("git")
    if found is None:
        pytest.fail("git is not on PATH: this module drives the real adapter, so install it.")
    return found


@pytest.fixture
def linked(tmp_path: Path) -> Path:
    """A linked worktree on branch `work`, whose history and `other`'s conflict on `SHARED`."""
    base = tmp_path / "base"
    base.mkdir()
    run_git("init", "--quiet", "--initial-branch=main", ".", cwd=base)
    commit(base, "base\n")
    run_git("branch", "work", cwd=base)
    commit(base, "other side\n")
    run_git("branch", "other", cwd=base)
    run_git("checkout", "--quiet", "--detach", cwd=base)
    tree = tmp_path / "wt"
    run_git("worktree", "add", "--quiet", str(tree), "work", cwd=base)
    commit(tree, "work side\n")
    return tree


def test_the_adapter_satisfies_the_port() -> None:
    assert isinstance(SubprocessGit(TOKEN), CommitBlockers)
    assert REBASE_FOLDERS == ("rebase-merge", "rebase-apply")


def test_a_linked_worktree_on_its_branch_has_no_blocker(linked: Path) -> None:
    assert SubprocessGit(TOKEN).commit_blocker(linked) is None


def test_a_stopped_rebase_in_a_linked_worktree_is_a_blocker_even_once_resolved(
    linked: Path,
) -> None:
    """The reviewer's case: conflict, resolution staged, no `UU` line, no `MERGE_HEAD`."""
    run_git("rebase", "other", cwd=linked, check=False)
    (linked / SHARED).write_text("resolved\n")
    run_git("add", SHARED, cwd=linked)

    assert not (linked / ".git" / "rebase-merge").exists()
    assert SubprocessGit(TOKEN).commit_blocker(linked) == REBASE_IN_PROGRESS


def test_a_stopped_apply_style_rebase_is_a_blocker(linked: Path) -> None:
    run_git("rebase", "--apply", "other", cwd=linked, check=False)

    assert SubprocessGit(TOKEN).commit_blocker(linked) == REBASE_IN_PROGRESS


def test_a_rebase_aborted_is_no_longer_a_blocker(linked: Path) -> None:
    run_git("rebase", "other", cwd=linked, check=False)
    run_git("rebase", "--abort", cwd=linked)

    assert SubprocessGit(TOKEN).commit_blocker(linked) is None


def test_a_detached_head_is_a_blocker(linked: Path) -> None:
    run_git("checkout", "--quiet", "--detach", cwd=linked)

    assert SubprocessGit(TOKEN).commit_blocker(linked) == DETACHED_HEAD


def test_a_cherry_pick_stopped_on_the_branch_is_not_a_blocker(linked: Path) -> None:
    run_git("cherry-pick", "other", cwd=linked, check=False)
    (linked / SHARED).write_text("resolved\n")
    run_git("add", SHARED, cwd=linked)

    assert SubprocessGit(TOKEN).commit_blocker(linked) is None
