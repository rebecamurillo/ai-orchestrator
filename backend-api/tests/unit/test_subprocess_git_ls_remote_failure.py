"""A failed `ls-remote` stops `sync`, `merge` and `catch_up`; it is not "no upstream" (#135).

Issue #135, the lead's decision of 2027-01-01: the origin-holds question is
`ls-remote --exit-code`; exit 2 is "not held" (the existing no-op), any other non-zero exit
raises the `GitError`. A revoked token or a vanished remote used to read as "the origin does
not hold the branch", so `git.sync` and `git.merge` ended `done · no upstream` and the Run went
on as if nothing had been asked. The same decision keeps `timeout_seconds` on a merge that
timed out with unmerged paths.

The remote is a bare repository under `tmp_path`, addressed by `file://`; "broken" is the
worktree's `origin` pointed at a path that does not exist, so nothing needs the network.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

from orchestrator.domain.ports.git import NO_UPSTREAM, GitError
from orchestrator.infrastructure.git.catch_up import catch_up
from orchestrator.infrastructure.git.subprocess_git import SubprocessGit

TOKEN = "ghp_0123456789abcdefghijklmnopqrstuvwxyz"
SHARED = "main"
FROM_BRANCH = "spec/example"
NEVER_PUSHED = "spec/never-pushed"
SEED_FILE = "README.md"
SECONDS = 120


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
    """A bare repository holding the shared branch and a spec branch that conflicts with it."""
    bare = tmp_path / "origin.git"
    run_git("init", "--quiet", "--bare", str(bare), cwd=tmp_path)
    seed = tmp_path / "seed"
    seed.mkdir()
    run_git("init", "--quiet", f"--initial-branch={SHARED}", ".", cwd=seed)
    commit_file(seed, SEED_FILE, "seed\n")
    run_git("checkout", "--quiet", "-b", FROM_BRANCH, cwd=seed)
    commit_file(seed, SEED_FILE, "spec side\n")
    run_git("checkout", "--quiet", SHARED, cwd=seed)
    commit_file(seed, SEED_FILE, "shared side\n")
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
    """The shared branch, attached by its exact name, in a worktree of a base clone."""
    base = tmp_path / "work" / "acme" / "widgets" / "base"
    git.clone_base(f"file://{origin}", base)
    git.fetch_base(base, SHARED)
    path = tmp_path / "work" / "acme" / "widgets" / "wt" / SHARED
    git.worktree_add(base, path, SHARED, None)
    return path


def break_origin(worktree: Path, tmp_path: Path) -> None:
    """The origin stops answering: every `ls-remote` now exits 128, not 2."""
    missing = tmp_path / "gone" / "origin.git"
    run_git("remote", "set-url", "origin", f"file://{missing}", cwd=worktree)


def head(worktree: Path) -> str:
    return run_git("rev-parse", "HEAD", cwd=worktree).strip()


# ── a broken origin raises ──────────────────────────────────────────────────


def test_a_sync_whose_ls_remote_fails_raises_rather_than_answering_no_upstream(
    git: SubprocessGit, worktree: Path, tmp_path: Path
) -> None:
    break_origin(worktree, tmp_path)

    with pytest.raises(GitError):
        git.sync(worktree, SHARED)


def test_a_merge_whose_ls_remote_fails_raises_rather_than_answering_no_upstream(
    git: SubprocessGit, worktree: Path, tmp_path: Path
) -> None:
    before = head(worktree)
    break_origin(worktree, tmp_path)

    with pytest.raises(GitError):
        git.merge(worktree, FROM_BRANCH)

    assert head(worktree) == before


def test_a_catch_up_whose_ls_remote_fails_raises_rather_than_moving_nothing(
    git: SubprocessGit, worktree: Path, tmp_path: Path
) -> None:
    break_origin(worktree, tmp_path)

    with pytest.raises(GitError):
        catch_up(git._run, git._attempt, worktree)


# ── a branch the origin does not hold is still the no-op (exit 2) ───────────


def test_a_sync_of_a_branch_the_origin_does_not_hold_still_answers_none(
    git: SubprocessGit, worktree: Path
) -> None:
    assert git.sync(worktree, NEVER_PUSHED) is None


def test_a_merge_of_a_branch_the_origin_does_not_hold_still_answers_no_upstream(
    git: SubprocessGit, worktree: Path
) -> None:
    assert git.merge(worktree, NEVER_PUSHED) is NO_UPSTREAM


# ── a merge that timed out with unmerged paths keeps its timeout ────────────


class _TimedOutMerge(SubprocessGit):
    """The real merge runs and leaves its unmerged paths; its failure then reads as a timeout,
    which is what a merge the adapter's limit killed mid-way looks like to `_with_conflicts`."""

    def _run(self, *arguments: str) -> str:
        try:
            return super()._run(*arguments)
        except GitError as error:
            if "merge" in arguments and "--no-ff" in arguments:
                error.timeout_seconds = SECONDS
            raise


def test_a_merge_that_timed_out_with_unmerged_paths_keeps_its_timeout_seconds(
    worktree: Path,
) -> None:
    timed_out = _TimedOutMerge(TOKEN)

    with pytest.raises(GitError) as raised:
        timed_out.merge(worktree, FROM_BRANCH)

    assert SEED_FILE in raised.value.output
    assert raised.value.timeout_seconds == SECONDS
