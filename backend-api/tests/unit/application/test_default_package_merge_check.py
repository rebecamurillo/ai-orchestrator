"""The default package's merge workflow decides with `run:` rows, against real `git` (#53).

Issue #53 (2026-12-24 revision): the merge workflow's agent trial-merge row parked every merge
Run. An agent holds no git credential (hard rule 5), so a prompt that told it to fetch, or a
lazy blob fetch in the blobless base clone, failed and the agent wrote `status: blocked`. The
check is now deterministic: `run:` rows read `origin/*`, which the engine fetches before each
row (`application/steps/remote_refs.py`), and need no credential of their own.

Structural (hard rule 6): no step id, row count or command text of the shipped file is named.
The merge workflows are the package entries the engine classes as merges (`shown_as: step`: an
interactive template, not first, with no conversation row), and every `run:` row of them is
executed as the shell executor does, in the Run's worktree of the hub's default branch. The
behaviour pinned is AD-37's: the check fails naming each path outside
`{initiative_folder}/{slug}/` (or the missing spec branch), and a conflict inside that folder is
left to `git.merge`.

The origin is a bare repository addressed by `file://`; it is moved away once the worktree is
open, so any row that reached for the network would fail as a credential-less one does.
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
from pathlib import Path

import pytest
import yaml

from orchestrator.infrastructure.git.subprocess_git import SubprocessGit

REPO_ROOT = Path(__file__).resolve().parents[4]
PACKAGE_DIR = REPO_ROOT / "deploy" / "package"
TOKEN = "ghp_0123456789abcdefghijklmnopqrstuvwxyz"
DEFAULT = "main"
FOLDER = "initiatives"
SLUG = "example"
SPEC_BRANCH = f"spec/{SLUG}"
SPEC_FILE = f"{FOLDER}/{SLUG}/SPEC.md"
NEW_FILE = f"{FOLDER}/{SLUG}/PRD.md"
OUTSIDE_FILE = "README.md"
INPUTS = {"base_branch": DEFAULT, "slug": SLUG, "initiative_folder": FOLDER}
EXPRESSION = re.compile(r"\{\{\s*(\w+)\s*\}\}")


def merge_run_rows() -> list[str]:
    """Every `run:` command of the package's merge workflows, rendered with `INPUTS`."""
    declared = yaml.safe_load((PACKAGE_DIR / "package.yaml").read_text())
    commands: list[str] = []
    for index, entry in enumerate(declared["sequence"]):
        if not str(entry["template"]).endswith(".yaml"):
            continue
        document = yaml.safe_load((PACKAGE_DIR / entry["template"]).read_text())
        steps = document["steps"]
        conversation = any(step.get("uses") == "conversation" for step in steps)
        if index == 0 or document.get("type") != "interactive" or conversation:
            continue
        commands += [
            EXPRESSION.sub(lambda m: str(INPUTS[m.group(1)]), str(step["run"]))
            for step in steps
            if "run" in step
        ]
    return commands


def run_git(*arguments: str, cwd: Path, check: bool = True) -> subprocess.CompletedProcess[str]:
    """Set up a fixture repository; the rows are what is under test, not this."""
    environment = {
        **os.environ,
        "GIT_AUTHOR_NAME": "e2e",
        "GIT_AUTHOR_EMAIL": "e2e@example.invalid",
        "GIT_COMMITTER_NAME": "e2e",
        "GIT_COMMITTER_EMAIL": "e2e@example.invalid",
    }
    return subprocess.run(  # fixed argv, no shell
        ["git", *arguments], cwd=cwd, env=environment, capture_output=True, text=True, check=check
    )


def commit(tree: Path, files: dict[str, str], message: str) -> None:
    for name, text in files.items():
        (tree / name).parent.mkdir(parents=True, exist_ok=True)
        (tree / name).write_text(text)
    run_git("add", "--all", cwd=tree)
    run_git("commit", "--quiet", "--message", message, cwd=tree)


def push(tree: Path, *refspecs: str) -> None:
    run_git("push", "--quiet", "--force", "origin", *refspecs, cwd=tree)


class Hub:
    """A hub origin, a writer's clone of it, and the merge Run's worktree once opened."""

    def __init__(self, tmp_path: Path, *, blobless: bool = False) -> None:
        self.tmp = tmp_path
        self.origin = tmp_path / "origin.git"
        bare = ("init", "--quiet", "--bare", f"--initial-branch={DEFAULT}", str(self.origin))
        run_git(*bare, cwd=tmp_path)
        if blobless:
            run_git("config", "uploadpack.allowFilter", "true", cwd=self.origin)
        self.writer = tmp_path / "writer"
        run_git("clone", "--quiet", f"file://{self.origin}", str(self.writer), cwd=tmp_path)
        run_git("checkout", "--quiet", "-b", DEFAULT, cwd=self.writer)
        commit(self.writer, {OUTSIDE_FILE: "hub\n", SPEC_FILE: "base\n"}, "seed")
        push(self.writer, DEFAULT)
        self.git = SubprocessGit(TOKEN)
        self.base = tmp_path / "work" / "acme" / "hub" / "base"
        self.worktree = tmp_path / "work" / "acme" / "hub" / "wt" / DEFAULT

    def spec(self, files: dict[str, str], *, start: str = DEFAULT) -> None:
        """`spec/<slug>` on the origin: one commit on `start` changing `files`."""
        run_git("checkout", "--quiet", "-B", SPEC_BRANCH, start, cwd=self.writer)
        commit(self.writer, files, "spec work")
        push(self.writer, SPEC_BRANCH)
        run_git("checkout", "--quiet", DEFAULT, cwd=self.writer)

    def land(self, files: dict[str, str]) -> None:
        """Someone lands a commit on the origin's default branch."""
        run_git("checkout", "--quiet", DEFAULT, cwd=self.writer)
        commit(self.writer, files, "landed")
        push(self.writer, DEFAULT)

    def open(self) -> None:
        """What `git.worktree` does for an attach-mode Run on the default branch."""
        self.git.clone_base(f"file://{self.origin}", self.base)
        self.git.fetch_base(self.base, DEFAULT)
        self.git.worktree_add(self.base, self.worktree, DEFAULT, None)

    def refresh(self) -> None:
        """What `remote_refs.refresh` does before each `run:` row."""
        self.git.fetch_base(self.base, DEFAULT)

    def cut_off(self) -> None:
        """No origin any more: a row that reaches for it fails, as one without a credential."""
        self.origin.rename(self.tmp / "unreachable.git")

    def rows(self) -> list[subprocess.CompletedProcess[str]]:
        """Each merge `run:` row, run as the shell executor runs it: `sh`, the worktree, a
        bare environment."""
        environment = {
            "PATH": os.environ.get("PATH", ""),
            "HOME": str(self.tmp),
            "LANG": "C.UTF-8",
            "GIT_TERMINAL_PROMPT": "0",
            "GIT_CONFIG_NOSYSTEM": "1",
        }
        return [
            subprocess.run(  # the package's own command, as `ProcessRunner` starts it
                command,
                shell=True,
                cwd=self.worktree,
                env=environment,
                capture_output=True,
                text=True,
                check=False,
            )
            for command in merge_run_rows()
        ]


def failed(results: list[subprocess.CompletedProcess[str]]) -> str:
    """The output of the first failing row; an empty string when every row passed."""
    for result in results:
        if result.returncode != 0:
            return result.stdout + result.stderr or "(no output)"
    return ""


@pytest.fixture(autouse=True)
def git_binary() -> None:
    if shutil.which("git") is None:
        pytest.fail("git is not on PATH: this module runs the package's commands on real git.")


@pytest.fixture
def hub(tmp_path: Path) -> Hub:
    return Hub(tmp_path)


def test_a_spec_branch_that_merges_cleanly_passes_every_row(hub: Hub) -> None:
    hub.spec({NEW_FILE: "prd\n"})
    hub.open()
    hub.cut_off()

    assert failed(hub.rows()) == ""


def test_a_change_outside_the_folder_fails_naming_the_path(hub: Hub) -> None:
    hub.spec({NEW_FILE: "prd\n", OUTSIDE_FILE: "changed by the spec\n"})
    hub.open()
    hub.cut_off()

    output = failed(hub.rows())

    assert OUTSIDE_FILE in output
    assert NEW_FILE not in output


def test_a_conflict_inside_the_folder_passes_and_is_left_to_the_merge_row(hub: Hub) -> None:
    hub.spec({SPEC_FILE: "spec side\n"})
    hub.land({SPEC_FILE: "main side\n"})
    hub.open()
    hub.cut_off()

    assert failed(hub.rows()) == ""


def test_a_conflict_outside_the_folder_fails_naming_the_path(hub: Hub) -> None:
    hub.spec({OUTSIDE_FILE: "spec side\n"})
    hub.land({OUTSIDE_FILE: "main side\n"})
    hub.open()
    hub.cut_off()

    assert OUTSIDE_FILE in failed(hub.rows())


def test_a_missing_spec_branch_fails_naming_it(hub: Hub) -> None:
    hub.open()
    hub.cut_off()

    assert f"origin/{SPEC_BRANCH}" in failed(hub.rows())


def test_a_retry_after_the_remote_was_fixed_reads_the_fixed_branch(hub: Hub) -> None:
    """Issue #53 point 1: the operator fixes `spec/<slug>` on the remote, then retries."""
    hub.spec({NEW_FILE: "prd\n", OUTSIDE_FILE: "changed by the spec\n"})
    hub.open()
    assert OUTSIDE_FILE in failed(hub.rows())
    hub.spec({NEW_FILE: "prd\n"})

    assert OUTSIDE_FILE in failed(hub.rows())
    hub.refresh()
    assert failed(hub.rows()) == ""


def test_the_check_reads_the_origin_default_branch_not_the_stale_local_one(hub: Hub) -> None:
    """The attached local branch keeps the commit the worktree opened on; the spec branch was
    cut from a later origin head. Judged against the local branch, the landed outside change
    would read as the spec's own."""
    hub.open()
    hub.land({OUTSIDE_FILE: "landed meanwhile\n"})
    hub.spec({NEW_FILE: "prd\n"})
    hub.refresh()
    hub.cut_off()

    assert failed(hub.rows()) == ""


def test_a_blobless_base_clone_without_the_blobs_still_decides_offline(tmp_path: Path) -> None:
    """The base clone is `--filter=blob:none`: the spec side's blob was never fetched, and the
    origin is gone, so a trial merge cannot read it. The decision still stands on refs and
    trees, and a conflict inside the folder still passes."""
    hub = Hub(tmp_path, blobless=True)
    hub.spec({SPEC_FILE: "spec side\n"})
    hub.land({SPEC_FILE: "main side\n"})
    hub.open()
    hub.cut_off()
    spec_blob = run_git("rev-parse", f"origin/{SPEC_BRANCH}:{SPEC_FILE}", cwd=hub.worktree)
    absent = subprocess.run(  # fixed argv, no shell
        ["git", "cat-file", "-e", spec_blob.stdout.strip()],
        cwd=hub.worktree,
        env={**os.environ, "GIT_NO_LAZY_FETCH": "1"},
        capture_output=True,
        check=False,
    )
    assert absent.returncode != 0, "fixture: the spec blob should be missing from the clone"

    assert failed(hub.rows()) == ""
