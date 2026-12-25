"""`infrastructure/git/ignored.py` against real `git`, and the #53 item 4 reproduction.

The fake answers whatever a test scripts, so "git refuses to stage a path under a
self-ignored folder" is a fact only a real process can settle. The last test drives the
prepare phase itself over a real repository and `FsWorkspace`: an Answer whose archive lives
under `.orchestrator/` (AD-22's self-ignored folder) parked `prepare failed` before the fix.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from dataclasses import replace
from pathlib import Path

import pytest

from orchestrator.application.rules.signals import ANSWER_KEY as SIGNAL_ANSWER_KEY
from orchestrator.application.steps import agent_prepare
from orchestrator.application.story_file import AUTO_RUN_RESULT
from orchestrator.domain.ports.git import Git, GitError
from orchestrator.domain.ports.git_ignored import IgnoredPaths
from orchestrator.infrastructure.git.ignored import NONE_IGNORED
from orchestrator.infrastructure.git.subprocess_git import SubprocessGit
from orchestrator.infrastructure.workspace.fs import FsWorkspace
from tests.unit.application.steps.agent_fixtures import (
    STORY_ID,
    a_gate_record,
    a_world,
    an_agent_row,
    an_attempt,
    resolved,
)

TOKEN = "ghp_0123456789abcdefghijklmnopqrstuvwxyz"
SELF_IGNORED = ".orchestrator"
RESULT = f"{SELF_IGNORED}/merge/result-trial.md"
ARCHIVED = f"{SELF_IGNORED}/merge/.answers/{STORY_ID}-attempt-1.md"
EXPECT = {"files": [f"{SELF_IGNORED}/merge/result-*.md"], "status_in": ["done", "blocked"]}
BLOCKED_FILE = (
    "---\nstatus: blocked\n---\n\n"
    f"# Trial merge\n\n{AUTO_RUN_RESULT}\n\nStatus: blocked\n"
    "Blocking condition: could not read Username\n"
)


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
def repo(tmp_path: Path) -> Path:
    """One commit, and a `.orchestrator/` folder that ignores itself, as AD-22 makes it."""
    tree = tmp_path / "wt"
    tree.mkdir()
    run_git("init", "--quiet", "--initial-branch=main", ".", cwd=tree)
    (tree / "README.md").write_text("seed\n")
    run_git("add", "--all", cwd=tree)
    run_git("commit", "--quiet", "--message", "seed", cwd=tree)
    (tree / SELF_IGNORED).mkdir()
    (tree / SELF_IGNORED / ".gitignore").write_text("*\n")
    return tree


@pytest.fixture
def git() -> SubprocessGit:
    return SubprocessGit(TOKEN)


def test_the_adapter_is_the_port(git: SubprocessGit) -> None:
    assert isinstance(git, Git)
    assert isinstance(git, IgnoredPaths)


def test_paths_under_a_self_ignored_folder_are_ignored_whether_or_not_they_exist(
    git: SubprocessGit, repo: Path
) -> None:
    (repo / "notes.md").write_text("untracked, not ignored\n")
    (repo / SELF_IGNORED / "merge").mkdir()
    (repo / RESULT).write_text(BLOCKED_FILE)

    answer = git.ignored(repo, [RESULT, ARCHIVED, "README.md", "notes.md"])

    assert answer == frozenset({RESULT, ARCHIVED})


def test_nothing_ignored_is_the_empty_set(git: SubprocessGit, repo: Path) -> None:
    assert git.ignored(repo, ["README.md", "docs/new.md"]) == frozenset()


def test_no_paths_is_the_empty_set(git: SubprocessGit, repo: Path) -> None:
    assert git.ignored(repo, []) == frozenset()


def test_a_tracked_file_inside_an_ignored_folder_is_not_ignored(
    git: SubprocessGit, repo: Path
) -> None:
    """Staging still reaches a tracked path, so it must still be staged."""
    (repo / SELF_IGNORED / "kept.md").write_text("forced\n")
    run_git("add", "--force", f"{SELF_IGNORED}/kept.md", cwd=repo)

    assert git.ignored(repo, [f"{SELF_IGNORED}/kept.md"]) == frozenset()


def test_a_non_ascii_path_comes_back_unquoted(git: SubprocessGit, repo: Path) -> None:
    path = f"{SELF_IGNORED}/résumé.md"

    assert git.ignored(repo, [path]) == frozenset({path})


def test_a_tree_that_is_no_repository_is_a_git_error(git: SubprocessGit, tmp_path: Path) -> None:
    bare = tmp_path / "not-a-repo"
    bare.mkdir()

    with pytest.raises(GitError) as raised:
        git.ignored(bare, ["a.md"])

    assert raised.value.exit_code != NONE_IGNORED


def test_answering_a_row_whose_archive_is_under_an_ignored_folder_prepares(
    git: SubprocessGit, repo: Path
) -> None:
    """The #53 item 4 reproduction over real git: the Answer archive moves the merge row's
    result into `.orchestrator/merge/.answers/` and the prepare phase completes."""
    (repo / SELF_IGNORED / "merge").mkdir()
    (repo / RESULT).write_text(BLOCKED_FILE)
    row = an_agent_row()
    world = a_world(
        with_resolved=resolved(expect=EXPECT),
        previous=an_attempt(row, 1),
        resume=a_gate_record(row, "answer", {SIGNAL_ANSWER_KEY: "the local ref is fresh"}),
    )
    ctx = replace(
        world.ctx,
        cwd=str(repo),
        ports=replace(world.ctx.ports, git=git, workspace=FsWorkspace),
    )

    refused = agent_prepare.writes(ctx, moves_only=True)

    assert refused is None
    assert not (repo / RESULT).exists()
    archived = (repo / ARCHIVED).read_text()
    assert "## Human Answer" in archived
    assert "the local ref is fresh" in archived
    assert run_git("status", "--porcelain", cwd=repo) == ""
