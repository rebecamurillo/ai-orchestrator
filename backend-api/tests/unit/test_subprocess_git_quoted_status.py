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
from orchestrator.application.rules.merge_conflict import unmerged_paths
from orchestrator.application.rules.porcelain import StagedPath
from orchestrator.application.steps.git_commit import _changed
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


def run_git(*arguments: str, cwd: Path, check: bool = True) -> str:
    """Set up a fixture repository. The adapter is what is under test, not this. `check`
    off is for the one command whose failure is the fixture: a merge that conflicts."""
    environment = {
        **os.environ,
        "GIT_AUTHOR_NAME": "e2e",
        "GIT_AUTHOR_EMAIL": "e2e@example.invalid",
        "GIT_COMMITTER_NAME": "e2e",
        "GIT_COMMITTER_EMAIL": "e2e@example.invalid",
    }
    return subprocess.run(  # fixed argv, no shell
        ["git", *arguments], cwd=cwd, env=environment, capture_output=True, text=True, check=check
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


def commit_all(worktree: Path, message: str) -> None:
    run_git("add", "--all", cwd=worktree)
    run_git("commit", "--quiet", "--no-verify", "--message", message, cwd=worktree)


def staged_status(worktree: Path) -> str:
    """What `git.commit` reads: everything staged, then porcelain without submodule state."""
    git = SubprocessGit(TOKEN)
    git.stage(worktree)
    return git.status(worktree, ignore_submodules=True)


def test_a_rename_with_both_ends_quoted_is_read_as_its_two_real_paths(worktree: Path) -> None:
    commit_all(worktree, "anchor")
    (worktree / "other dir").mkdir()
    run_git("mv", ANCHOR, "other dir/x.md", cwd=worktree)

    status = staged_status(worktree)

    assert status == 'R  "my dir/AGENTS.md" -> "other dir/x.md"\n'
    assert _changed(status) == (ANCHOR, "other dir/x.md")
    assert protected_paths.uncommitted(status) == (
        Change(path=ANCHOR, kind="deleted"),
        Change(path="other dir/x.md", kind="added"),
    )


def test_a_rename_into_a_quoted_anchor_name_is_read_as_its_two_real_paths(
    worktree: Path,
) -> None:
    (worktree / ANCHOR).unlink()
    (worktree / "my dir").rmdir()
    (worktree / "src").mkdir()
    (worktree / "src" / "a.md").write_text("# a\n")
    commit_all(worktree, "source")
    (worktree / "new dir").mkdir()
    run_git("mv", "src/a.md", "new dir/AGENTS.md", cwd=worktree)

    status = staged_status(worktree)

    assert status == 'R  src/a.md -> "new dir/AGENTS.md"\n'
    assert _changed(status) == ("src/a.md", "new dir/AGENTS.md")


def test_a_file_named_with_the_arrow_is_one_path_and_no_anchor(worktree: Path) -> None:
    (worktree / ANCHOR).unlink()
    (worktree / "my dir").rmdir()
    (worktree / "notes -> AGENTS.md").write_text("notes\n")
    rule = protected_paths.FrameAnchors(git=SubprocessGit(TOKEN), worktree=worktree)

    status = staged_status(worktree)

    assert status == 'A  "notes -> AGENTS.md"\n'
    assert _changed(status) == ("notes -> AGENTS.md",)
    staged = tuple(StagedPath(path) for path in _changed(status))
    assert rule.check(changed=staged, accepted=()) == ()


def test_an_unmerged_path_in_a_spaced_folder_is_read_as_its_real_path(worktree: Path) -> None:
    conflicted = worktree / "my dir" / "c.md"
    conflicted.write_text("base\n")
    commit_all(worktree, "base")
    run_git("branch", "side", cwd=worktree)
    conflicted.write_text("ours\n")
    commit_all(worktree, "ours")
    run_git("checkout", "--quiet", "side", cwd=worktree)
    conflicted.write_text("theirs\n")
    commit_all(worktree, "theirs")
    run_git("checkout", "--quiet", "feature", cwd=worktree)
    run_git("merge", "--no-edit", "side", cwd=worktree, check=False)

    status = SubprocessGit(TOKEN).status(worktree)

    assert 'UU "my dir/c.md"\n' in status
    assert unmerged_paths(status) == ("my dir/c.md",)
