"""`domain/ports/git_error.py` and the causes the adapter records on it (issue #135).

Issue #135, the lead's decision of 2027-01-01: a git failure is named by what git reported.
The application layer cannot run git (AD-2), so the adapter states the two facts only it can
know on the `GitError` — a refused fast-forward that is a divergence, and the unmerged paths
of a conflicted merge — and `origin_holds` tells "absent" (exit 2) from "broken" (any other
exit). The remote is a bare repository under `tmp_path`, so nothing needs the network.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from collections.abc import Callable
from pathlib import Path

import pytest

from orchestrator.domain.ports.git import GitError as ReExported
from orchestrator.domain.ports.git_error import GitError
from orchestrator.infrastructure.git.catch_up import REF_ABSENT_EXIT_CODE, catch_up, origin_holds
from orchestrator.infrastructure.git.subprocess_git import SubprocessGit

TOKEN = "ghp_0123456789abcdefghijklmnopqrstuvwxyz"
BRANCH = "main"
FEATURE = "chore/bmad-init"
SEED_FILE = "README.md"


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


def commit_file(tree: Path, name: str, content: str) -> None:
    (tree / name).write_text(content)
    run_git("add", "--all", cwd=tree)
    run_git("commit", "--quiet", "--message", content.strip(), cwd=tree)


@pytest.fixture
def origin(tmp_path: Path) -> Path:
    """A bare repository holding `main` and `FEATURE`, which conflict on `SEED_FILE`."""
    bare = tmp_path / "origin.git"
    run_git("init", "--quiet", "--bare", str(bare), cwd=tmp_path)
    seed = tmp_path / "seed"
    seed.mkdir()
    run_git("init", "--quiet", f"--initial-branch={BRANCH}", ".", cwd=seed)
    commit_file(seed, SEED_FILE, "seed\n")
    run_git("checkout", "--quiet", "-b", FEATURE, cwd=seed)
    commit_file(seed, SEED_FILE, "feature side\n")
    run_git("checkout", "--quiet", BRANCH, cwd=seed)
    commit_file(seed, SEED_FILE, "main side\n")
    run_git("push", "--quiet", f"file://{bare}", BRANCH, FEATURE, cwd=seed)
    run_git("symbolic-ref", "HEAD", f"refs/heads/{BRANCH}", cwd=bare)
    return bare


@pytest.fixture
def git() -> SubprocessGit:
    return SubprocessGit(TOKEN)


@pytest.fixture
def worktree(git: SubprocessGit, origin: Path, tmp_path: Path) -> Path:
    """`main`, attached by name, in a worktree of a base clone."""
    base = tmp_path / "work" / "base"
    git.clone_base(f"file://{origin}", base)
    git.fetch_base(base, BRANCH)
    path = tmp_path / "work" / "wt" / BRANCH
    git.worktree_add(base, path, BRANCH, None)
    return path


def move_origin(origin: Path, tmp_path: Path, message: str) -> None:
    """Someone else pushes one commit on `main`."""
    elsewhere = tmp_path / "elsewhere"
    run_git("clone", "--quiet", f"file://{origin}", str(elsewhere), cwd=tmp_path)
    commit_file(elsewhere, "theirs.txt", message)
    run_git("push", "--quiet", "origin", BRANCH, cwd=elsewhere)


# ── the error itself ────────────────────────────────────────────────────────


def test_a_plain_error_names_no_cause_and_is_the_one_the_port_exports() -> None:
    error = GitError(command="git fetch", exit_code=128, output="fatal: nope")

    assert ReExported is GitError
    assert (error.command, error.exit_code, error.output) == ("git fetch", 128, "fatal: nope")
    assert error.timeout_seconds is None
    assert error.diverged is False
    assert error.unmerged_paths == ()
    assert str(error) == "git fetch exited 128: fatal: nope"


# ── origin_holds ────────────────────────────────────────────────────────────


def test_origin_holds_is_true_on_exit_zero_false_on_exit_two_and_raises_otherwise(
    tmp_path: Path,
) -> None:
    def answering(error: GitError | None) -> Callable[..., str]:
        def run(*arguments: str) -> str:
            assert "--exit-code" in arguments
            assert f"refs/heads/{FEATURE}" in arguments
            if error is not None:
                raise error
            return f"sha\trefs/heads/{FEATURE}\n"

        return run

    absent = GitError(command="git ls-remote", exit_code=REF_ABSENT_EXIT_CODE, output="")
    broken = GitError(command="git ls-remote", exit_code=128, output="fatal: auth")

    assert origin_holds(answering(None), tmp_path, FEATURE) is True
    assert origin_holds(answering(absent), tmp_path, FEATURE) is False
    with pytest.raises(GitError) as raised:
        origin_holds(answering(broken), tmp_path, FEATURE)
    assert raised.value is broken


def test_a_catch_up_whose_fetch_fails_after_ls_remote_answered_raises_the_fetch(
    worktree: Path,
) -> None:
    refusal = GitError(command="git fetch", exit_code=128, output="could not read from remote")

    def run(*arguments: str) -> str:
        if "ls-remote" in arguments:
            return f"sha\trefs/heads/{BRANCH}\n"
        raise refusal

    def attempt(*_arguments: str) -> str | None:
        return f"{BRANCH}\n"

    with pytest.raises(GitError) as raised:
        catch_up(run, attempt, worktree)

    assert raised.value is refusal


# ── sync: a divergence is marked, nothing else is ───────────────────────────


def test_a_sync_refused_for_divergence_is_marked_diverged(
    git: SubprocessGit, worktree: Path, origin: Path, tmp_path: Path
) -> None:
    move_origin(origin, tmp_path, "theirs\n")
    commit_file(worktree, "ours.txt", "ours\n")

    with pytest.raises(GitError) as raised:
        git.sync(worktree, BRANCH)

    assert raised.value.diverged is True


def test_a_sync_refused_by_an_untracked_file_is_not_marked_diverged(
    git: SubprocessGit, worktree: Path, origin: Path, tmp_path: Path
) -> None:
    move_origin(origin, tmp_path, "theirs\n")
    (worktree / "theirs.txt").write_text("in the way\n")

    with pytest.raises(GitError) as raised:
        git.sync(worktree, BRANCH)

    assert raised.value.diverged is False
    assert raised.value.timeout_seconds is None


# ── merge: a conflict carries its unmerged paths ────────────────────────────


def test_a_conflicted_merge_carries_its_unmerged_paths(git: SubprocessGit, worktree: Path) -> None:
    with pytest.raises(GitError) as raised:
        git.merge(worktree, FEATURE)

    assert raised.value.unmerged_paths == (SEED_FILE,)
    assert raised.value.timeout_seconds is None
