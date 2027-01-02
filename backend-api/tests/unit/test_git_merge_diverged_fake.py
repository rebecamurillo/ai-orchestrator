"""`git.merge` writes one `diverged` line when `Git.divergent_branch` answers a branch (#126).

Issue #126, Operator decision 2027-01-01: the line is a fact for the Operator; the row's
status, reason, park and `output_ref` are what they are without it.
"""

from __future__ import annotations

from pathlib import Path

from orchestrator.application.steps.context import StepContext
from orchestrator.application.steps.git_merge import DIVERGED, KIND, GitMergeExecutor
from orchestrator.domain.ports.git import NO_UPSTREAM, GitError
from tests.unit.fakes.git import FakeGit
from tests.unit.step_fixtures import BRANCH, a_context, a_row, a_worktree, an_environment

LINE = f"diverged: not fast-forwarded to origin/{BRANCH}, left as it is"


def a_merge_context(git: FakeGit) -> StepContext:
    row = a_row(kind=KIND, with_resolved={"from": "feat/epic-1", "timeout_min": 5})
    return a_context(row, git=git, env=an_environment(worktrees=(a_worktree(),)))


def lines_of(ctx: StepContext) -> tuple[str, ...]:
    return ctx.ports.step_log.writes[0][3]  # type: ignore[union-attr]


def test_the_line_reuses_the_worktree_kinds_words() -> None:
    assert DIVERGED.format(branch=BRANCH) == LINE


def test_a_diverged_branch_writes_exactly_one_line_and_keeps_the_outcome() -> None:
    for merged in ("beef", NO_UPSTREAM, None):
        plain = GitMergeExecutor().execute(a_merge_context(FakeGit(merge=[merged])))
        git = FakeGit(merge=[merged], divergent_branch=[BRANCH])
        ctx = a_merge_context(git)

        result = GitMergeExecutor().execute(ctx)

        assert [line for line in lines_of(ctx) if "diverged" in line] == [LINE]
        assert result.model_dump(exclude={"log_path"}) == plain.model_dump(exclude={"log_path"})
        assert git.called("divergent_branch") == [(Path(str(ctx.cwd)),)]


def test_a_branch_not_diverged_writes_no_line() -> None:
    ctx = a_merge_context(FakeGit(merge=["beef"], divergent_branch=[None]))

    result = GitMergeExecutor().execute(ctx)

    assert result.status == "done" and result.output_ref == "beef"
    assert not [line for line in lines_of(ctx) if "diverged" in line]


def test_a_diverged_question_that_fails_writes_no_line_and_leaves_the_outcome() -> None:
    timeout = GitError(command="git merge-base", exit_code=124, output="timed out")
    ctx = a_merge_context(FakeGit(merge=["beef"], divergent_branch=[timeout]))

    result = GitMergeExecutor().execute(ctx)

    assert result.status == "done" and result.output_ref == "beef"
    assert result.reason is None and result.park is None
    assert not [line for line in lines_of(ctx) if "diverged" in line]


def test_a_conflict_does_not_ask_whether_the_branch_diverged() -> None:
    conflict = GitError(command="git merge", exit_code=1, output="CONFLICT")
    conflict.unmerged_paths = ("a",)
    git = FakeGit(merge=[conflict], divergent_branch=[BRANCH])
    ctx = a_merge_context(git)

    result = GitMergeExecutor().execute(ctx)

    assert result.park is not None and result.park.kind == "merge_conflict"
    assert git.called("divergent_branch") == []
    assert lines_of(ctx)[-1] == "  CONFLICT"
