"""The working folder leaves the branch after the pull request opens (issue #128, D-2 to D-6).

This module owns a fixture Template shaped like the end of the issue templates — write the
folder, commit, push, open the pull request, delete the folder, commit, push again, merge —
plans it, and drives every planned row after `checkout` through the registered executors:
the real git adapter on a worktree of a bare `file://` origin under `tmp_path`, the real
process runner, the real workspace, and the shared `FakeGitHub`. It never reads a shipped
`templates/*.yaml` (hard rule 6).

GitHub moves an open pull request's head a moment after its branch is pushed; the fake does
not, so the test sets the fake's head after `push-removal` to the removal commit, or during
`merge`'s bounded wait for it (the clock's `on_sleep` hook), or never, for the stop where
GitHub still reports the old head at the end of that wait.

`remove-folder` refuses a path the base branch holds (review of #128, 2027-01-02): the
fixture's row carries the same guard as the issue templates' row, run by the real shell.
"""

from __future__ import annotations

import os
import shutil
import subprocess
from collections.abc import Callable
from dataclasses import dataclass, field, replace
from pathlib import Path

import pytest

from orchestrator.application.steps import git_commit, git_push, pr_merge, pr_open, shell
from orchestrator.application.steps.registry import executor_for
from orchestrator.application.templates.plan import plan_run
from orchestrator.application.templates.plan_model import ResolvedTree
from orchestrator.application.templates.validate import validate
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.ids import new_id
from orchestrator.domain.ports.github import CheckRun
from orchestrator.domain.values import StepResult
from orchestrator.infrastructure.git.subprocess_git import SubprocessGit
from orchestrator.infrastructure.process.runner import RealProcessRunner
from orchestrator.infrastructure.workspace.fs import FsWorkspace
from tests.unit.application.templates import plan_fixtures
from tests.unit.fakes.clock import FakeClock
from tests.unit.fakes.github import FakeGitHub
from tests.unit.fakes.run_status import FakeRunStatus
from tests.unit.fakes.templates import FakeTemplateVersionRepository
from tests.unit.step_fixtures import a_context, a_worktree, an_environment, without

#: The executor modules register their kinds on import; `executor_for` reads that registry.
KINDS = (shell.KIND, git_commit.KIND, git_push.KIND, pr_open.KIND, pr_merge.KIND)

TOKEN = "ghp_0123456789abcdefghijklmnopqrstuvwxyz"
MAIN = "main"
BRANCH = "fix/issue-128"
ISSUE = 128
FOLDER = "notes"
PR_FILE = f"{FOLDER}/PR.md"
FILES = (PR_FILE, f"{FOLDER}/issue.md")
REMOVAL = f"chore: remove the working folder of issue #{ISSUE} (orchestrator)"
GREEN = ((CheckRun("unit", "completed", "success", "https://ci/unit"),), ())

TEMPLATE = """name: issue-folder-removal
version: 1
inputs:
  project:     { type: project,    required: true }
  repository:  { type: repository, required: true }
  base_branch: { type: string,     required: true }
  branch:      { type: string,     required: true }
  issue:       { type: number,     required: true }
  issue_folder: { type: path,      required: true }
  merge:       { type: enum, values: [auto, manual], default: auto }
steps:
  - id: checkout
    uses: git.worktree
    with: { base: "{{base_branch}}", branch: "{{branch}}", mode: attach }
    gate: deterministic
  - id: write
    role: deterministic
    run: >-
      mkdir -p notes
      && printf "# Fix the widget\\n\\nThe widget no longer breaks.\\n" > notes/PR.md
      && echo "the issue" > notes/issue.md
    timeout_min: 5
    gate: deterministic
  - id: commit-notes
    role: deterministic
    uses: git.commit
    with: { message: "docs: pull request text for issue #{{issue}} (orchestrator)" }
    gate: deterministic
  - id: push
    role: deterministic
    uses: git.push
    with: { branch: "{{branch}}" }
    retry: { max: 1, sync_first: true }
    gate: deterministic
  - id: pr
    role: deterministic
    uses: pr.open
    with:
      branch: "{{branch}}"
      base: "{{base_branch}}"
      body_file: "notes/PR.md"
      closes: "{{issue}}"
    gate: deterministic
  - id: remove-folder
    role: deterministic
    run: >-
      v='{{issue_folder}}'; b='origin/{{base_branch}}'; f=$v;
      while :; do case "$f" in */) f=${f%/};; *) break;; esac; done;
      case "/$f/" in *//*|*/./*|*/../*|*/.git/*) printf 'remove-folder: issue_folder is "%s",
      which is not a relative path of plain folder names; nothing removed\\n' "$v" >&2; exit 1;;
      esac;
      p=; rest=$f/; while [ -n "$rest" ]; do p=$p${rest%%/*}; rest=${rest#*/};
      if [ -L "$p" ]; then printf 'remove-folder: %s passes through a symbolic link; nothing
      removed\\n' "$v" >&2; exit 1; fi; p=$p/; done;
      git rev-parse --verify --quiet "$b^{commit}" >/dev/null || { printf 'remove-folder: %s is
      unknown in this worktree; nothing removed\\n' "$b" >&2; exit 1; };
      if git cat-file -e "$b:$f" 2>/dev/null || git ls-tree -r --name-only "$b" | F=$f awk
      'BEGIN { f = tolower(ENVIRON["F"]); n = length(f) } { p = tolower($0); if (p == f
      || substr(p, 1, n + 1) == f "/") { found = 1; exit } } END { exit !found }'; then
      printf 'remove-folder: %s exists on %s; it is not the working folder of this Run, nothing
      removed\\n' "$v" "${b#origin/}" >&2; exit 1; fi;
      rm -rf -- "$f"
    timeout_min: 5
    gate: deterministic
  - id: commit-removal
    role: deterministic
    uses: git.commit
    with: { message: "chore: remove the working folder of issue #{{issue}} (orchestrator)" }
    gate: deterministic
  - id: push-removal
    role: deterministic
    uses: git.push
    with: { branch: "{{branch}}" }
    retry: { max: 1, sync_first: true }
    gate: deterministic
  - id: merge
    role: deterministic
    uses: pr.merge
    with:
      branch: "{{branch}}"
      mode: "{{merge}}"
      base: "{{base_branch}}"
      method: squash
      wait_min: 10
    gate: deterministic
"""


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


def tree(repository: Path, ref: str) -> list[str]:
    return run_git("ls-tree", "-r", "--name-only", ref, cwd=repository).split()


def planned_rows(merge: str) -> list[StepRun]:
    result = validate(TEMPLATE, templates=FakeTemplateVersionRepository([]))
    assert list(result.errors) == []
    assert result.template is not None
    plan = plan_run(
        ResolvedTree(root=result.template, callees=()),
        plan_fixtures.inputs(
            values={"branch": BRANCH, "issue": ISSUE, "issue_folder": FOLDER, "merge": merge}
        ),
        git=plan_fixtures.repo_init_git(),
        base_dir=plan_fixtures.BASE,
        bmad_version=plan_fixtures.BMAD_VERSION,
    )
    run_id = new_id()
    return [
        StepRun(
            id=new_id(),
            run_id=run_id,
            seq=row.seq,
            path=row.path,
            label=row.label,
            kind=row.kind,
            gate=row.gate,
            status="running",
            with_resolved=row.with_resolved,
            frame=row.frame,
            role=row.role,
        )
        for row in sorted(plan.rows, key=lambda planned: planned.seq)
    ]


@dataclass
class Drive:
    """One drive of the fixture's rows: what each row ended with, in the order they ran."""

    origin: Path
    worktree: Path
    github: FakeGitHub
    clock: FakeClock
    results: dict[str, StepResult] = field(default_factory=dict)
    order: list[tuple[str, str]] = field(default_factory=list)
    pr_text: str | None = None
    calls_before_merge: int = 0

    def origin_head(self) -> str:
        return run_git("rev-parse", BRANCH, cwd=self.origin).strip()


Hook = Callable[[Drive], None]


def drive(
    tmp_path: Path,
    *,
    merge: str = "auto",
    after_push_removal: Hook | None = None,
    on_sleep: Hook | None = None,
    seeded: tuple[str, ...] = (),
) -> Drive:
    """Plan the fixture and run each row after `checkout`, stopping at the first not `done`.

    `seeded` files are on the base branch before the Run starts; `on_sleep` runs at each sleep
    of the one clock every row shares.
    """
    planned = planned_rows(merge)
    at = [row.path for row in planned].index("checkout")
    checkout, rows = planned[at], planned[at + 1 :]
    branch = checkout.with_resolved["branch"]
    assert branch == BRANCH
    work_dir = tmp_path / "work"
    origin = tmp_path / "origin.git"
    run_git("init", "--quiet", "--bare", str(origin), cwd=tmp_path)
    seed = tmp_path / "seed"
    seed.mkdir()
    run_git("init", "--quiet", f"--initial-branch={MAIN}", ".", cwd=seed)
    for name in ("README.md", *seeded):
        (seed / name).parent.mkdir(parents=True, exist_ok=True)
        (seed / name).write_text("seed\n")
    run_git("add", "--all", cwd=seed)
    run_git("commit", "--quiet", "--message", "seed", cwd=seed)
    run_git("push", "--quiet", f"file://{origin}", f"{MAIN}:{MAIN}", cwd=seed)
    run_git("symbolic-ref", "HEAD", f"refs/heads/{MAIN}", cwd=origin)
    git = SubprocessGit(TOKEN)
    base = work_dir / "acme" / "widgets" / "base"
    git.clone_base(f"file://{origin}", base)
    git.fetch_base(base, MAIN)
    worktree = work_dir / "acme" / "widgets" / "wt" / branch
    git.worktree_add(base, worktree, branch, f"origin/{MAIN}")

    done = Drive(origin=origin, worktree=worktree, github=FakeGitHub(), clock=FakeClock())
    if on_sleep is not None:
        done.clock.on_sleep = lambda: on_sleep(done)
    env = an_environment(
        repository_url="https://github.com/acme/widgets.git",
        default_branch=MAIN,
        worktrees=(a_worktree(branch=branch, path=str(worktree), created_branch=True),),
    )
    for row in rows:
        if row.path == "remove-folder":
            done.pr_text = (worktree / PR_FILE).read_text()
        if row.path == "merge":
            done.calls_before_merge = len(done.github.calls)
        context = without(
            a_context(row, env=env, git=git, process=RealProcessRunner(), cwd=str(worktree)),
            work_dir=str(work_dir),
            workspace=lambda _root: FsWorkspace(str(worktree)),
            github=done.github,
            run_status=FakeRunStatus(),
            clock=done.clock,
        )
        executor = executor_for(row.kind)
        assert executor is not None, row.kind
        done.order.append(("start", row.path))
        result = executor.execute(context)
        done.results[row.path] = result
        done.order.append((result.status, row.path))
        if result.status != "done":
            break
        if row.path == "push-removal" and after_push_removal is not None:
            after_push_removal(done)
    return done


def github_follows_the_branch(done: Drive) -> None:
    """What GitHub does on a push to a pull request's branch: its head moves, checks report."""
    head = done.origin_head()
    done.github.pull_requests = [
        (branch, replace(pr, head_sha=head)) for branch, pr in done.github.pull_requests
    ]
    done.github.checks[head] = [GREEN]


def test_a_second_push_after_the_pull_request_opened_pushes_the_new_head(
    tmp_path: Path,
) -> None:
    done = drive(tmp_path, after_push_removal=github_follows_the_branch)

    assert done.results["push-removal"].status == "done"
    head = run_git("rev-parse", "HEAD", cwd=done.worktree).strip()
    assert done.origin_head() == head
    assert head == done.results["commit-removal"].output_ref
    first = done.results["commit-notes"].output_ref
    assert run_git("rev-parse", f"{head}~1", cwd=done.worktree).strip() == first
    assert run_git("log", "-1", "--format=%s", head, cwd=done.worktree).strip() == REMOVAL


def test_merge_accepts_the_removal_commit_as_the_pull_requests_head(tmp_path: Path) -> None:
    done = drive(tmp_path, after_push_removal=github_follows_the_branch)

    removal = done.results["commit-removal"].output_ref
    assert done.results["merge"].status == "done", done.results["merge"].reason
    merges = done.github.called("merge_pull")
    assert len(merges) == 1
    assert merges[0][3] == removal
    assert {result.status for result in done.results.values()} == {"done"}
    assert list(done.results) == [
        "write",
        "commit-notes",
        "push",
        "pr",
        "remove-folder",
        "commit-removal",
        "push-removal",
        "merge",
    ]


def open_reads_by_merge(done: Drive) -> int:
    """The reads of the open pull request after `push-removal` (`pr` read one before)."""
    calls = done.github.calls[done.calls_before_merge :]
    return len([args for name, args in calls if name == "pulls" and args[3] == "open"])


def test_merge_parks_when_github_still_reports_the_first_push_after_the_wait(
    tmp_path: Path,
) -> None:
    done = drive(tmp_path)

    first = "a" * 40  # the head `FakeGitHub.create_pull` answers for the first push
    removal = done.results["commit-removal"].output_ref
    assert done.github.pull_requests[0][1].head_sha == first
    merge = done.results["merge"]
    assert merge.status == "error"
    assert merge.park is not None and merge.park.kind == "push_rejected"
    assert merge.reason == pr_merge.NOT_OURS.format(theirs=first, ours=removal)
    assert done.github.called("merge_pull") == []
    rereads = pr_merge.HEAD_WAIT_SECONDS // pr_merge.HEAD_POLL_SECONDS
    assert done.clock.slept == [pr_merge.HEAD_POLL_SECONDS] * rereads
    assert open_reads_by_merge(done) == 1 + rereads


def test_merge_goes_on_when_github_catches_up_during_the_wait(tmp_path: Path) -> None:
    at = 2
    sleeps: list[None] = []

    def github_catches_up(done: Drive) -> None:
        sleeps.append(None)
        if len(sleeps) == at:
            github_follows_the_branch(done)

    done = drive(tmp_path, on_sleep=github_catches_up)

    removal = done.results["commit-removal"].output_ref
    assert done.results["merge"].status == "done", done.results["merge"].reason
    assert done.github.called("merge_pull")[0][3] == removal
    assert done.clock.slept[:at] == [pr_merge.HEAD_POLL_SECONDS] * at
    assert open_reads_by_merge(done) == 1 + at


def test_remove_folder_refuses_a_folder_the_base_branch_holds(tmp_path: Path) -> None:
    done = drive(tmp_path, seeded=(f"{FOLDER}/kept.md",))

    refused = done.results["remove-folder"]
    assert refused.status == "error"
    assert refused.park is not None and refused.park.kind == "verify_failed"
    assert refused.output_ref is not None
    assert (
        f"remove-folder: {FOLDER} exists on {MAIN}; it is not the working folder of this Run, "
        "nothing removed"
    ) in Path(refused.output_ref).read_text()
    assert list(done.results)[-1] == "remove-folder"
    assert (done.worktree / PR_FILE).is_file()
    assert (done.worktree / FOLDER / "kept.md").is_file()
    assert done.origin_head() == done.results["commit-notes"].output_ref
    assert done.github.called("merge_pull") == []


def test_remove_folder_removes_a_folder_the_base_branch_lacks(tmp_path: Path) -> None:
    done = drive(tmp_path, after_push_removal=github_follows_the_branch)

    assert done.results["remove-folder"].status == "done"
    assert not (done.worktree / FOLDER).exists()
    assert done.results["commit-removal"].status == "done"


def test_the_pull_request_body_is_pr_md_and_the_removal_runs_after_it(tmp_path: Path) -> None:
    done = drive(tmp_path, after_push_removal=github_follows_the_branch)

    assert done.pr_text is not None
    title, body = pr_open.title_and_body(done.pr_text, "", BRANCH)
    number = done.github.pull_requests[0][1].number
    assert done.github.bodies[number] == (title, pr_open.full_body(body, ISSUE, PR_FILE))
    assert title == "Fix the widget"
    assert done.order.index(("done", "pr")) < done.order.index(("start", "remove-folder"))


def test_a_commit_before_the_pull_request_holds_the_working_folder(tmp_path: Path) -> None:
    done = drive(tmp_path, after_push_removal=github_follows_the_branch)

    sha = done.results["commit-notes"].output_ref
    assert sha is not None
    assert set(FILES) <= set(tree(done.worktree, sha))


def test_manual_mode_ends_with_the_pushed_head_free_of_the_folder(tmp_path: Path) -> None:
    done = drive(tmp_path, merge="manual")

    merge = done.results["merge"]
    assert merge.status == "done"
    assert merge.reason == pr_merge.LEFT == "merge left to a person"
    assert done.github.called("merge_pull") == []
    assert not [path for path in tree(done.origin, BRANCH) if path.startswith(f"{FOLDER}/")]


def test_every_kind_the_fixture_names_has_an_executor() -> None:
    assert all(executor_for(kind) is not None for kind in KINDS)
