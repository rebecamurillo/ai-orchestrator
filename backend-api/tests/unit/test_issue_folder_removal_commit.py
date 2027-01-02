"""A `git.commit` whose only change deletes a tracked folder makes a commit (issue #128, D-1).

The issue templates remove their working folder in the branch's last commit. That commit
holds deletions and nothing else, so this test proves, over the real git adapter and a bare
`file://` origin under `tmp_path`, that the `shell` row deleting the folder and the
`git.commit` row after it end with a new commit whose tree lacks the folder and whose parent
holds it.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

from orchestrator.application.steps.git_commit import NO_CHANGES, GitCommitExecutor
from orchestrator.application.steps.shell import ShellExecutor
from orchestrator.infrastructure.git.subprocess_git import SubprocessGit
from orchestrator.infrastructure.process.runner import RealProcessRunner
from tests.unit.step_fixtures import a_context, a_row, a_worktree, an_environment, without

TOKEN = "ghp_0123456789abcdefghijklmnopqrstuvwxyz"
MAIN = "main"
BRANCH = "fix/issue-128"
FOLDER = "notes"
FILES = ("notes/PR.md", "notes/issue.md")


@pytest.fixture(autouse=True)
def git_binary() -> str:
    found = shutil.which("git")
    if found is None:
        pytest.fail("git is not on PATH: this module drives the real adapter, so install it.")
    return found


def run_git(*arguments: str, cwd: Path) -> str:
    """Set up or read a fixture repository. The adapter is what is under test, not this."""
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


def tree(worktree: Path, ref: str) -> list[str]:
    return run_git("ls-tree", "-r", "--name-only", ref, cwd=worktree).split()


@pytest.fixture
def work_dir(tmp_path: Path) -> Path:
    return tmp_path / "work"


@pytest.fixture
def worktree(tmp_path: Path, work_dir: Path) -> Path:
    """A Run's worktree whose HEAD tracks `notes/` and has no other change."""
    bare = tmp_path / "origin.git"
    run_git("init", "--quiet", "--bare", str(bare), cwd=tmp_path)
    seed = tmp_path / "seed"
    seed.mkdir()
    run_git("init", "--quiet", f"--initial-branch={MAIN}", ".", cwd=seed)
    (seed / "README.md").write_text("seed\n")
    run_git("add", "--all", cwd=seed)
    run_git("commit", "--quiet", "--message", "seed", cwd=seed)
    run_git("push", "--quiet", f"file://{bare}", f"{MAIN}:{MAIN}", cwd=seed)
    run_git("symbolic-ref", "HEAD", f"refs/heads/{MAIN}", cwd=bare)
    git = SubprocessGit(TOKEN)
    base = work_dir / "acme" / "widgets" / "base"
    git.clone_base(f"file://{bare}", base)
    git.fetch_base(base, MAIN)
    path = work_dir / "acme" / "widgets" / "wt" / BRANCH
    git.worktree_add(base, path, BRANCH, f"origin/{MAIN}")
    for name in FILES:
        (path / name).parent.mkdir(parents=True, exist_ok=True)
        (path / name).write_text(f"{name}\n")
    git.stage(path)
    git.commit(path, "docs: working folder")
    return path


def test_a_commit_whose_only_change_deletes_a_folder_makes_a_commit(
    worktree: Path, work_dir: Path
) -> None:
    git = SubprocessGit(TOKEN)
    env = an_environment(worktrees=(a_worktree(branch=BRANCH, path=str(worktree)),))
    before = git.head_sha(worktree)

    remove = a_row(
        kind="shell",
        with_resolved={"command": f"rm -rf -- '{FOLDER}'", "timeout_min": 5},
        path="remove-folder",
    )
    removal = ShellExecutor().execute(
        without(
            a_context(remove, env=env, git=git, process=RealProcessRunner(), cwd=str(worktree)),
            work_dir=str(work_dir),
        )
    )
    assert removal.status == "done", removal.reason
    assert not (worktree / FOLDER).exists()

    commit = a_row(
        kind="git.commit",
        with_resolved={"message": "chore: remove the working folder of issue #128 (orchestrator)"},
        path="commit-removal",
    )
    result = GitCommitExecutor().execute(
        without(a_context(commit, env=env, git=git, cwd=str(worktree)), work_dir=str(work_dir))
    )

    assert result.status == "done", result.reason
    assert result.reason != NO_CHANGES
    assert result.output_ref == git.head_sha(worktree)
    assert result.output_ref != before
    assert not [path for path in tree(worktree, "HEAD") if path.startswith(f"{FOLDER}/")]
    assert set(FILES) <= set(tree(worktree, "HEAD~1"))
