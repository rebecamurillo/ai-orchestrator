"""A `git.merge` row on a branch left diverged by its catch-up says so in its log (#126).

Issue #126, Operator decision 2027-01-01: when the catch-up before `git.merge` leaves the
checked-out branch diverged from `origin/{branch}`, the row's step log holds one line naming
the branch and saying "diverged". A branch only ahead of, or level with, its origin head gets
no such line. Status, reason, park and `output_ref` are what they are today in every case.

Runs `GitMergeExecutor` over the real `SubprocessGit`; the remote is a bare repository under
`tmp_path`, addressed by `file://`.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

from orchestrator.application.steps.context import StepContext
from orchestrator.application.steps.git_merge import KIND, GitMergeExecutor
from orchestrator.infrastructure.git.subprocess_git import SubprocessGit
from tests.unit.fakes.step_log import FakeStepLog
from tests.unit.step_fixtures import a_context, a_row, a_worktree, an_environment

TOKEN = "ghp_0123456789abcdefghijklmnopqrstuvwxyz"
SHARED = "main"
FROM_BRANCH = "spec/example"
SEED_FILE = "README.md"
LANDED_FILE = "landed.txt"
SPEC_FILE = "spec.txt"
LOCAL_FILE = "local.txt"
DIVERGED_LINE = f"diverged: not fast-forwarded to origin/{SHARED}, left as it is"


@pytest.fixture(autouse=True)
def git_binary() -> str:
    found = shutil.which("git")
    if found is None:
        pytest.fail("git is not on PATH: this module drives the real adapter, so install it.")
    return found


def run_git(*arguments: str, cwd: Path) -> str:
    """Set up a fixture repository. The executor and adapter are under test, not this."""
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


def land_on_origin(origin: Path, tmp_path: Path) -> None:
    """Someone lands one commit on the shared branch behind the Run's back."""
    other = tmp_path / "other"
    run_git("clone", "--quiet", f"file://{origin}", "--branch", SHARED, str(other), cwd=tmp_path)
    commit_file(other, LANDED_FILE, "landed meanwhile")
    run_git("push", "--quiet", "origin", SHARED, cwd=other)


def a_merge_context(git: SubprocessGit, worktree: Path) -> StepContext:
    row = a_row(kind=KIND, with_resolved={"from": FROM_BRANCH, "timeout_min": 5})
    recorded = a_worktree(branch=SHARED, path=str(worktree), created_branch=False)
    return a_context(row, git=git, env=an_environment(worktrees=(recorded,)), cwd=str(worktree))


def lines_of(ctx: StepContext) -> tuple[str, ...]:
    step_log = ctx.ports.step_log
    assert isinstance(step_log, FakeStepLog)
    return step_log.writes[0][3]


def diverged_lines(ctx: StepContext) -> list[str]:
    return [line for line in lines_of(ctx) if line.startswith("diverged:")]


def test_a_merge_on_a_diverged_branch_logs_one_diverged_line_and_stays_done(
    git: SubprocessGit, worktree: Path, origin: Path, tmp_path: Path
) -> None:
    land_on_origin(origin, tmp_path)
    commit_file(worktree, LOCAL_FILE, "local work")
    ctx = a_merge_context(git, worktree)

    result = GitMergeExecutor().execute(ctx)

    assert result.status == "done"
    assert result.reason is None and result.park is None
    assert result.output_ref == git.head_sha(worktree)
    assert DIVERGED_LINE in lines_of(ctx)
    assert diverged_lines(ctx) == [DIVERGED_LINE]


def test_a_merge_on_a_branch_only_ahead_logs_no_diverged_line(
    git: SubprocessGit, worktree: Path
) -> None:
    commit_file(worktree, LOCAL_FILE, "local work")
    ctx = a_merge_context(git, worktree)

    result = GitMergeExecutor().execute(ctx)

    assert result.status == "done"
    assert result.reason is None and result.park is None
    assert result.output_ref == git.head_sha(worktree)
    assert diverged_lines(ctx) == []


def test_a_merge_on_a_branch_level_with_its_origin_logs_no_diverged_line(
    git: SubprocessGit, worktree: Path
) -> None:
    ctx = a_merge_context(git, worktree)

    result = GitMergeExecutor().execute(ctx)

    assert result.status == "done"
    assert result.reason is None and result.park is None
    assert result.output_ref == git.head_sha(worktree)
    assert diverged_lines(ctx) == []


def test_a_merge_on_a_branch_strictly_behind_logs_no_diverged_line(
    git: SubprocessGit, worktree: Path, origin: Path, tmp_path: Path
) -> None:
    land_on_origin(origin, tmp_path)
    ctx = a_merge_context(git, worktree)

    result = GitMergeExecutor().execute(ctx)

    assert result.status == "done"
    assert result.reason is None and result.park is None
    assert result.output_ref == git.head_sha(worktree)
    assert diverged_lines(ctx) == []
