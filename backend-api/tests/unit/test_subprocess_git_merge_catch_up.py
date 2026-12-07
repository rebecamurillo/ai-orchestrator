"""`infrastructure/git/catch_up.py` and `Git.merge`'s use of it, against real `git` (#53).

Issue #53 (2026-12-05): a Run attached to the shared branch merged onto the commit it had
attached to while someone landed a commit on the origin. The merge commit did not descend
from the origin head, the push was rejected, and `sync` (fast-forward only) could never fix
it, so every `retry` parked `push_rejected` again. `Git.merge` now fast-forwards the
worktree's branch onto its origin head first when it is strictly behind, and leaves a
branch with commits of its own exactly as it was.

The remote is a bare repository under `tmp_path`, addressed by `file://`.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

from orchestrator.domain.ports.git import GitError
from orchestrator.infrastructure.git.catch_up import catch_up
from orchestrator.infrastructure.git.subprocess_git import SubprocessGit

TOKEN = "ghp_0123456789abcdefghijklmnopqrstuvwxyz"
SHARED = "main"
FROM_BRANCH = "spec/example"
SEED_FILE = "README.md"
LANDED_FILE = "landed.txt"
SPEC_FILE = "spec.txt"
LOCAL_FILE = "local.txt"


@pytest.fixture(autouse=True)
def git_binary() -> str:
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


def commit_file(tree: Path, name: str, message: str) -> None:
    (tree / name).write_text(f"{message}\n")
    run_git("add", "--all", cwd=tree)
    run_git("commit", "--quiet", "--message", message, cwd=tree)


@pytest.fixture
def origin(tmp_path: Path) -> Path:
    """A bare repository holding the shared branch and one spec branch cut from it."""
    bare = tmp_path / "origin.git"
    run_git("init", "--quiet", "--bare", str(bare), cwd=tmp_path)
    seed = tmp_path / "seed"
    seed.mkdir()
    run_git("init", "--quiet", f"--initial-branch={SHARED}", ".", cwd=seed)
    commit_file(seed, SEED_FILE, "seed")
    run_git("checkout", "--quiet", "-b", FROM_BRANCH, cwd=seed)
    commit_file(seed, SPEC_FILE, "spec work")
    run_git(
        "push",
        "--quiet",
        f"file://{bare}",
        f"{SHARED}:{SHARED}",
        f"{FROM_BRANCH}:{FROM_BRANCH}",
        cwd=seed,
    )
    run_git("symbolic-ref", "HEAD", f"refs/heads/{SHARED}", cwd=bare)
    return bare


@pytest.fixture
def git() -> SubprocessGit:
    return SubprocessGit(TOKEN)


@pytest.fixture
def worktree(git: SubprocessGit, origin: Path, tmp_path: Path) -> Path:
    """The shared branch, attached by its exact name — a merge Run's own worktree."""
    base = tmp_path / "work" / "acme" / "widgets" / "base"
    git.clone_base(f"file://{origin}", base)
    git.fetch_base(base, SHARED)
    path = tmp_path / "work" / "acme" / "widgets" / "wt" / SHARED
    git.worktree_add(base, path, SHARED, None)
    return path


def land_on_origin(origin: Path, tmp_path: Path) -> str:
    """Someone lands one commit on the shared branch behind the Run's back; its sha."""
    other = tmp_path / "other"
    run_git("clone", "--quiet", f"file://{origin}", "--branch", SHARED, str(other), cwd=tmp_path)
    commit_file(other, LANDED_FILE, "landed meanwhile")
    run_git("push", "--quiet", "origin", SHARED, cwd=other)
    return run_git("rev-parse", "HEAD", cwd=other).strip()


def head_parents(worktree: Path) -> list[str]:
    return run_git("rev-list", "--parents", "-n", "1", "HEAD", cwd=worktree).split()[1:]


# ── Git.merge on a branch the origin moved ahead of ─────────────────────────


def test_a_merge_on_a_stale_branch_is_built_on_the_origin_head(
    git: SubprocessGit, worktree: Path, origin: Path, tmp_path: Path
) -> None:
    landed = land_on_origin(origin, tmp_path)

    sha = git.merge(worktree, FROM_BRANCH)

    assert sha == git.head_sha(worktree)
    assert head_parents(worktree)[0] == landed
    assert (worktree / LANDED_FILE).exists()
    assert (worktree / SPEC_FILE).exists()


def test_the_merge_then_pushes_without_a_rejection(
    git: SubprocessGit, worktree: Path, origin: Path, tmp_path: Path
) -> None:
    """The production wedge: before the fix this push was rejected on every retry."""
    land_on_origin(origin, tmp_path)
    git.merge(worktree, FROM_BRANCH)

    git.push(worktree, SHARED, set_upstream=False)

    pushed = run_git("rev-parse", SHARED, cwd=origin).strip()
    assert pushed == git.head_sha(worktree)


def test_a_branch_with_commits_of_its_own_is_left_as_it_is(
    git: SubprocessGit, worktree: Path, origin: Path, tmp_path: Path
) -> None:
    """Diverged: joining the two histories is the Operator's choice, not this function's."""
    land_on_origin(origin, tmp_path)
    commit_file(worktree, LOCAL_FILE, "local work")
    local = git.head_sha(worktree)

    git.merge(worktree, FROM_BRANCH)

    assert head_parents(worktree)[0] == local
    assert not (worktree / LANDED_FILE).exists()


# ── catch_up on its own ─────────────────────────────────────────────────────


def test_a_branch_strictly_behind_is_fast_forwarded(
    git: SubprocessGit, worktree: Path, origin: Path, tmp_path: Path
) -> None:
    landed = land_on_origin(origin, tmp_path)

    assert catch_up(git._run, git._attempt, worktree) is not None
    assert git.head_sha(worktree) == landed


def test_a_branch_level_with_its_origin_moves_nothing(git: SubprocessGit, worktree: Path) -> None:
    before = git.head_sha(worktree)

    assert catch_up(git._run, git._attempt, worktree) is None
    assert git.head_sha(worktree) == before


def test_a_branch_ahead_of_its_origin_moves_nothing(git: SubprocessGit, worktree: Path) -> None:
    commit_file(worktree, LOCAL_FILE, "local work")
    before = git.head_sha(worktree)

    assert catch_up(git._run, git._attempt, worktree) is None
    assert git.head_sha(worktree) == before


def test_a_branch_the_origin_does_not_hold_moves_nothing(
    git: SubprocessGit, worktree: Path
) -> None:
    run_git("checkout", "--quiet", "-b", "feat/never-pushed", cwd=worktree)
    before = git.head_sha(worktree)

    assert catch_up(git._run, git._attempt, worktree) is None
    assert git.head_sha(worktree) == before


def test_a_detached_head_moves_nothing(git: SubprocessGit, worktree: Path) -> None:
    run_git("checkout", "--quiet", "--detach", cwd=worktree)
    before = git.head_sha(worktree)

    assert catch_up(git._run, git._attempt, worktree) is None
    assert git.head_sha(worktree) == before


def test_a_failed_fetch_is_raised_not_swallowed(worktree: Path) -> None:
    """The caller reports git's words (hard rule 7); nothing here retries or hides it."""
    refusal = GitError(command="git fetch", exit_code=128, output="could not read from remote")

    def attempt(*arguments: str) -> str | None:
        return "refs/heads/main\n" if "ls-remote" not in arguments else "sha\trefs/heads/main\n"

    def refused(*_arguments: str) -> str:
        raise refusal

    with pytest.raises(GitError) as raised:
        catch_up(refused, attempt, worktree)

    assert raised.value is refusal
