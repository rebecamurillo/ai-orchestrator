"""A `git.commit` whose only change deletes a tracked folder makes a commit (issue #128, D-1).

The issue templates remove their working folder in the branch's last commit. That commit
holds deletions and nothing else, so this test proves, over the real git adapter and a bare
`file://` origin under `tmp_path`, that the `shell` row deleting the folder and the
`git.commit` row after it end with a new commit whose tree lacks the folder and whose parent
holds it.

The `shell` row runs the issue templates' guarded command (review of #128, 2027-01-02) with
the real shell: a path the base branch holds, a path that is not a plain relative folder, and
a base the worktree does not know are refused and nothing is deleted.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from pathlib import Path

import pytest

from orchestrator.application.steps.git_commit import NO_CHANGES, GitCommitExecutor
from orchestrator.application.steps.shell import ShellExecutor
from orchestrator.domain.values import StepResult
from orchestrator.infrastructure.git.subprocess_git import SubprocessGit
from orchestrator.infrastructure.process.runner import RealProcessRunner
from tests.unit.application.templates.test_issue_folder_removal_plan import planned_removal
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
    return a_run_worktree(tmp_path, work_dir)


def a_run_worktree(tmp_path: Path, work_dir: Path, seeded: tuple[str, ...] = ()) -> Path:
    """A Run's worktree whose HEAD adds `notes/` to a base holding README.md and `seeded`."""
    bare = tmp_path / "origin.git"
    run_git("init", "--quiet", "--bare", str(bare), cwd=tmp_path)
    seed = tmp_path / "seed"
    seed.mkdir()
    run_git("init", "--quiet", f"--initial-branch={MAIN}", ".", cwd=seed)
    for name in ("README.md", *seeded):
        (seed / name).parent.mkdir(parents=True, exist_ok=True)
        (seed / name).write_text("seed\n")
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


def remove_folder(worktree: Path, work_dir: Path, folder: str, base: str = MAIN) -> StepResult:
    """The `remove-folder` row, planned with `folder` and `base`, run by the real shell."""
    git = SubprocessGit(TOKEN)
    env = an_environment(worktrees=(a_worktree(branch=BRANCH, path=str(worktree)),))
    command = planned_removal(folder, base)
    remove = a_row(
        kind="shell", with_resolved={"command": command, "timeout_min": 5}, path="remove-folder"
    )
    return ShellExecutor().execute(
        without(
            a_context(remove, env=env, git=git, process=RealProcessRunner(), cwd=str(worktree)),
            work_dir=str(work_dir),
        )
    )


def refused_with(result: StepResult) -> str:
    """The refusal the row's log holds, once the row parked `verify_failed`."""
    assert result.status == "error"
    assert result.park is not None and result.park.kind == "verify_failed"
    assert result.output_ref is not None
    return Path(result.output_ref).read_text()


def test_a_commit_whose_only_change_deletes_a_folder_makes_a_commit(
    worktree: Path, work_dir: Path
) -> None:
    git = SubprocessGit(TOKEN)
    env = an_environment(worktrees=(a_worktree(branch=BRANCH, path=str(worktree)),))
    before = git.head_sha(worktree)

    removal = remove_folder(worktree, work_dir, FOLDER)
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


@pytest.mark.parametrize(
    "folder", [FOLDER, f"{FOLDER}/", "notes with space", "notes with space/"], ids=repr
)
def test_a_folder_the_base_lacks_is_removed_whatever_its_spelling(
    tmp_path: Path, work_dir: Path, folder: str
) -> None:
    worktree = a_run_worktree(tmp_path, work_dir)
    (worktree / "notes with space").mkdir()
    (worktree / "notes with space" / "a.md").write_text("a\n")

    result = remove_folder(worktree, work_dir, folder)

    assert result.status == "done", result.reason
    assert not (worktree / folder).exists()
    assert (worktree / "README.md").is_file()


@pytest.mark.parametrize(
    ("folder", "kept"),
    [
        ("docs", "docs/guide.md"),
        ("docs/", "docs/guide.md"),
        ("docs/a b", "docs/a b/page.md"),
        ("docs/a b/", "docs/a b/page.md"),
        ("README.md", "README.md"),
    ],
    ids=repr,
)
def test_a_path_the_base_holds_is_refused_and_nothing_is_removed(
    tmp_path: Path, work_dir: Path, folder: str, kept: str
) -> None:
    worktree = a_run_worktree(tmp_path, work_dir, seeded=("docs/guide.md", "docs/a b/page.md"))
    git = SubprocessGit(TOKEN)
    before = git.head_sha(worktree)

    result = remove_folder(worktree, work_dir, folder)

    assert (
        f"remove-folder: {folder} exists on {MAIN}; it is not the working folder of this Run, "
        "nothing removed"
    ) in refused_with(result)
    assert (worktree / kept).is_file()
    assert set(FILES) <= set(tree(worktree, "HEAD"))
    assert git.head_sha(worktree) == before


@pytest.mark.parametrize(
    "folder",
    [
        *("", ".", "./", "/", "..", "../notes", "./notes", "notes/.", "a//b"),
        *(".git", ".git/", ".git/hooks", "notes/.git", "a/.git/b"),
    ],
    ids=repr,
)
def test_a_path_that_is_not_a_plain_relative_folder_is_refused(
    worktree: Path, work_dir: Path, folder: str
) -> None:
    result = remove_folder(worktree, work_dir, folder)

    assert (
        f'remove-folder: issue_folder is "{folder}", which is not a relative path of plain '
        "folder names; nothing removed"
    ) in refused_with(result)
    assert set(FILES) <= {
        str(path.relative_to(worktree)) for path in worktree.rglob("*") if path.is_file()
    }
    assert (worktree / ".git").exists()


@pytest.mark.parametrize("folder", ["link", "link/", "link/new", "link/new/deeper"], ids=repr)
def test_a_path_through_a_symbolic_link_is_refused_and_the_target_survives(
    tmp_path: Path, worktree: Path, work_dir: Path, folder: str
) -> None:
    outside = tmp_path / "outside"
    (outside / "new" / "deeper").mkdir(parents=True)
    (outside / "new" / "deeper" / "keep.txt").write_text("keep\n")
    (worktree / "link").symlink_to(outside, target_is_directory=True)

    result = remove_folder(worktree, work_dir, folder)

    assert (
        f"remove-folder: {folder} passes through a symbolic link; nothing removed"
    ) in refused_with(result)
    assert (outside / "new" / "deeper" / "keep.txt").is_file()
    assert (worktree / "link").is_symlink()


@pytest.mark.parametrize("folder", ["upper", "upper/", "UPPER/page.md", "uPpEr"], ids=repr)
def test_a_path_the_base_holds_under_another_letter_case_is_refused(
    tmp_path: Path, work_dir: Path, folder: str
) -> None:
    """`git cat-file` looks paths up case-sensitively; on a case-insensitive file system
    `rm -rf upper` deletes `Upper/`. The row refuses before `rm` on any file system: the
    lower-case folder written here survives whether or not it is `Upper/` itself."""
    worktree = a_run_worktree(tmp_path, work_dir, seeded=("Upper/page.md",))
    (worktree / "upper").mkdir(exist_ok=True)
    (worktree / "upper" / "mine.md").write_text("mine\n")

    result = remove_folder(worktree, work_dir, folder)

    assert (
        f"remove-folder: {folder} exists on {MAIN}; it is not the working folder of this Run, "
        "nothing removed"
    ) in refused_with(result)
    assert (worktree / "Upper" / "page.md").is_file()
    assert (worktree / "upper" / "mine.md").is_file()


@pytest.mark.parametrize(
    "folder", ["x$(touch PWNED)", "x`touch PWNED`", "docs/$(touch PWNED)/.."], ids=repr
)
def test_a_command_in_the_value_never_runs(worktree: Path, work_dir: Path, folder: str) -> None:
    remove_folder(worktree, work_dir, folder)

    assert not (worktree / "PWNED").exists()
    assert (worktree / FOLDER).is_dir()


def test_a_command_in_the_base_never_runs(worktree: Path, work_dir: Path) -> None:
    result = remove_folder(worktree, work_dir, FOLDER, base="m$(touch PWNED)")

    assert "remove-folder: origin/m$(touch PWNED) is unknown in this worktree" in refused_with(
        result
    )
    assert not (worktree / "PWNED").exists()


def test_a_base_this_worktree_does_not_know_is_refused(worktree: Path, work_dir: Path) -> None:
    result = remove_folder(worktree, work_dir, FOLDER, base="no-such-base")

    assert (
        "remove-folder: origin/no-such-base is unknown in this worktree; nothing removed"
    ) in refused_with(result)
    assert (worktree / FOLDER).is_dir()
