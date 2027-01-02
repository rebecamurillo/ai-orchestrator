"""`application/steps/git_worktree.py`: a dirty worktree no running Run holds (issue #142).

AD-14 as amended on 2027-01-01 (Operator decision on #142, commit `fb662e2c`): the leftover
of an ended Run is kept in a `wip:` commit and the worktree is reused. It is still refused,
with the `worktree dirty` reason and park, when a merge is in progress or the index has
unmerged paths, when a leftover path is a protected anchor, or when that commit fails.
"""

from __future__ import annotations

from pathlib import Path

from orchestrator.application.steps.git_worktree import (
    DIRTY,
    KIND,
    REUSED,
    GitWorktreeExecutor,
)
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.ports.git import GitError
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.workspace import FakeWorkspace
from tests.unit.step_fixtures import (
    BRANCH,
    DEFAULT_BRANCH,
    WORKTREE,
    a_context,
    a_row,
    a_worktree,
    an_environment,
)
from tests.unit.test_git_commit_executor import Hits

RESOLVED = {"base": DEFAULT_BRANCH, "branch": BRANCH, "timeout_min": 5}

#: A `FakeWorkspace` whose root answers `exists(".")`: the worktree is already there.
PRESENT = {".": ""}

LEFTOVER = "?? _bmad-output/issues/130/issue.md\n"


def a_worktree_row() -> StepRun:
    return a_row(kind=KIND, with_resolved=dict(RESOLVED))


def test_a_leftover_untracked_file_is_committed_as_wip_and_the_worktree_is_reused() -> None:
    git = FakeGit(base_exists=[True], status=[LEFTOVER], merge_in_progress=[False])
    context = a_context(
        a_worktree_row(),
        git=git,
        workspace=FakeWorkspace(files=dict(PRESENT)),
        env=an_environment(worktrees=(a_worktree(),)),
    )

    result = GitWorktreeExecutor().execute(context)

    assert result.status == "done", result.reason
    assert result.park is None
    assert result.reason == f"{REUSED} · leftover committed (1 files)"
    assert git.called("stage") == [(Path(WORKTREE), None)]
    commits = git.called("commit")
    assert len(commits) == 1
    assert commits[0][0] == Path(WORKTREE)
    assert commits[0][1].startswith("wip:")
    assert git.called("worktree_add") == []
    assert git.called("status") == [(Path(WORKTREE), True)]
    assert result.run_updates is not None
    assert result.run_updates.worktree_path == WORKTREE


def test_a_leftover_modified_file_is_committed_and_counted_on_the_reuse_reason() -> None:
    git = FakeGit(
        base_exists=[True],
        status=[" M src/thing.py\n?? notes.txt\n"],
        merge_in_progress=[False],
    )
    context = a_context(a_worktree_row(), git=git, workspace=FakeWorkspace(files=dict(PRESENT)))

    result = GitWorktreeExecutor().execute(context)

    assert result.status == "done", result.reason
    assert result.reason == f"{REUSED} · leftover committed (2 files)"
    assert git.called("stage") == [(Path(WORKTREE), None)]
    assert len(git.called("commit")) == 1


def test_a_leftover_that_a_commit_refuses_parks_dirty_with_gits_output() -> None:
    error = GitError(command="git commit", exit_code=1, output="fatal: unable to write index")
    git = FakeGit(base_exists=[True], status=[LEFTOVER], merge_in_progress=[False], commit=[error])
    context = a_context(a_worktree_row(), git=git, workspace=FakeWorkspace(files=dict(PRESENT)))

    result = GitWorktreeExecutor().execute(context)

    assert result.status == "error"
    assert result.park is not None
    assert result.park.kind == "misconfigured"
    assert result.park.reason == DIRTY.format(path=WORKTREE)
    assert result.output_ref == "fatal: unable to write index"
    assert git.called("commit") != []


def test_a_leftover_protected_anchor_still_parks_dirty_and_commits_nothing() -> None:
    git = FakeGit(base_exists=[True], status=["?? AGENTS.md\n"], merge_in_progress=[False])
    context = a_context(
        a_worktree_row(),
        git=git,
        workspace=FakeWorkspace(files=dict(PRESENT)),
        protected_paths=Hits("AGENTS.md"),
    )

    result = GitWorktreeExecutor().execute(context)

    assert result.status == "error"
    assert result.park is not None
    assert result.park.kind == "misconfigured"
    assert result.park.reason == DIRTY.format(path=WORKTREE)
    assert git.called("stage") == []
    assert git.called("commit") == []


def test_a_merge_in_progress_still_parks_dirty_and_commits_nothing() -> None:
    git = FakeGit(base_exists=[True], status=[" M src/a.py\n"], merge_in_progress=[True])
    context = a_context(a_worktree_row(), git=git, workspace=FakeWorkspace(files=dict(PRESENT)))

    result = GitWorktreeExecutor().execute(context)

    assert result.status == "error"
    assert result.park is not None
    assert result.park.kind == "misconfigured"
    assert result.park.reason == DIRTY.format(path=WORKTREE)
    assert git.called("stage") == []
    assert git.called("commit") == []


def test_unmerged_paths_in_the_index_still_park_dirty_and_commit_nothing() -> None:
    git = FakeGit(base_exists=[True], status=["UU src/a.py\n"], merge_in_progress=[False])
    context = a_context(a_worktree_row(), git=git, workspace=FakeWorkspace(files=dict(PRESENT)))

    result = GitWorktreeExecutor().execute(context)

    assert result.status == "error"
    assert result.park is not None
    assert result.park.kind == "misconfigured"
    assert result.park.reason == DIRTY.format(path=WORKTREE)
    assert git.called("stage") == []
    assert git.called("commit") == []


def test_a_clean_worktree_is_reused_with_no_stage_and_no_commit() -> None:
    git = FakeGit(base_exists=[True], status=[""])
    context = a_context(a_worktree_row(), git=git, workspace=FakeWorkspace(files=dict(PRESENT)))

    result = GitWorktreeExecutor().execute(context)

    assert result.status == "done"
    assert result.reason == REUSED
    assert git.called("stage") == []
    assert git.called("commit") == []
