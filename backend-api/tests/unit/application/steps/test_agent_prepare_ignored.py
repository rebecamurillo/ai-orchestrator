"""The prepare phase over paths git ignores, and the step log a prepare refusal writes.

Issue #53 item 4 (1.0.0-beta.7, a package `merge` Run): the agent trial-merge row expects its
result under `.orchestrator/merge/`, the self-ignored folder of AD-22. The Operator answered
the row's `blocked` stop; the Answer archive moved that result into
`.orchestrator/merge/.answers/` and the phase staged both ends of the move. Git refuses both:
the source was never tracked and is gone (`pathspec … did not match`, exit 128) and the
destination is ignored (`paths are ignored`, exit 1). The row parked `prepare failed`
whatever the Operator answered, and the attempt carried no step log saying why.

What this module pins, over the shared fakes (the real-git half is
`tests/unit/test_subprocess_git_ignored.py`): **a path git ignores is never handed to
`stage`**, and **a prepare refusal writes git's own words into the attempt's step log**.
"""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path
from typing import Any

from orchestrator.application.rules.signals import ANSWER_KEY as SIGNAL_ANSWER_KEY
from orchestrator.application.steps import agent_prepare
from orchestrator.application.steps.agent import AgentExecutor
from orchestrator.application.steps.context import StepContext
from orchestrator.application.steps.step_log import GitRecorder
from orchestrator.application.story_file import AUTO_RUN_RESULT
from orchestrator.domain.ports.git import GitError
from tests.unit.application.steps.agent_fixtures import (
    HEAD_SHA,
    SPEC_FOLDER,
    STORY_ID,
    WORK_DIR,
    WORKTREE,
    World,
    a_gate_record,
    a_world,
    an_agent_row,
    an_attempt,
    resolved,
)
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.step_log import FakeStepLog

RESULT = ".orchestrator/merge/result-trial.md"
ARCHIVED = f".orchestrator/merge/.answers/{STORY_ID}-attempt-1.md"
CONTEXT_FILE = f"{SPEC_FOLDER}/project-context.md"
EXPECT = {"files": [".orchestrator/merge/result-*.md"], "status_in": ["done", "blocked"]}

BLOCKED_FILE = (
    "---\nstatus: blocked\n---\n\n"
    f"# Trial merge\n\n{AUTO_RUN_RESULT}\n\nStatus: blocked\n"
    "Blocking condition: could not read Username\n"
)

IGNORED_OUTPUT = (
    "The following paths are ignored by one of your .gitignore files:\n"
    ".orchestrator/merge\n"
    "hint: Use -f if you really want to add them."
)


def answered(git: FakeGit) -> World:
    """The merge row's second attempt, resumed by the Operator's Answer."""
    row = an_agent_row()
    return a_world(
        with_resolved=resolved(expect=EXPECT),
        files={RESULT: BLOCKED_FILE},
        previous=an_attempt(row, 1),
        resume=a_gate_record(row, "answer", {SIGNAL_ANSWER_KEY: "the local ref is fresh"}),
        git=git,
    )


def with_step_log(ctx: StepContext) -> tuple[StepContext, FakeStepLog]:
    step_log = FakeStepLog(WORK_DIR)
    return replace(ctx, ports=replace(ctx.ports, step_log=step_log)), step_log


def staged(git: FakeGit) -> list[Any]:
    return [call[1] for call in git.called("stage")]


# ── an ignored path is not a pathspec ───────────────────────────────────────


def test_an_answer_archived_under_an_ignored_folder_reaches_the_harness() -> None:
    """The #53 reproduction: both ends of the archive are ignored, so neither is staged,
    the context document still is, and the row dispatches instead of parking."""
    git = FakeGit(
        status=["", "", f"A  {CONTEXT_FILE}"],
        ignored=[frozenset({RESULT, ARCHIVED})],
        head_sha=[HEAD_SHA],
    )
    world = answered(git)

    result = AgentExecutor().execute(world.ctx)

    assert RESULT not in staged(git)
    assert ARCHIVED not in staged(git)
    assert CONTEXT_FILE in staged(git)
    assert [call["method"] for call in world.harness.calls] == ["start", "wait"]
    assert result.reason != agent_prepare.PREPARE_FAILED
    assert world.workspace.read(RESULT) is None
    assert "the local ref is fresh" in (world.workspace.read(ARCHIVED) or "")


def test_the_ignore_question_names_every_target_once_in_the_worktree() -> None:
    git = FakeGit(status=[""], ignored=[frozenset({RESULT, ARCHIVED})], head_sha=[HEAD_SHA])
    world = answered(git)

    agent_prepare.writes(world.ctx)

    ((worktree, paths),) = git.called("ignored")
    assert worktree == Path(WORKTREE)
    assert sorted(paths) == sorted([RESULT, ARCHIVED, CONTEXT_FILE])


def test_when_every_target_is_ignored_nothing_is_staged_or_committed() -> None:
    """A session-mode delivery writes no documents, so the archive is the only target."""
    git = FakeGit(status=[""], ignored=[frozenset({RESULT, ARCHIVED})], head_sha=[HEAD_SHA])
    world = answered(git)

    refused = agent_prepare.writes(world.ctx, moves_only=True)

    assert refused is None
    assert git.called("stage") == []
    assert git.called("commit") == []
    assert world.workspace.read(ARCHIVED) is not None


def test_a_failing_ignore_question_parks_like_any_other_prepare_git_failure() -> None:
    refusal = GitError(command="git check-ignore", exit_code=128, output="fatal: not a repo")
    world = answered(FakeGit(status=[""], ignored=[refusal], head_sha=[HEAD_SHA]))

    result = agent_prepare.writes(world.ctx)

    assert result is not None
    assert result.reason == agent_prepare.PREPARE_FAILED
    assert result.output_ref == "fatal: not a repo"


# ── the report: git's own words in the step log (hard rule 7) ───────────────


def test_a_prepare_refusal_writes_gits_command_exit_and_output_to_the_step_log() -> None:
    refusal = GitError(
        command=f"git -C {WORKTREE} add -A -- {CONTEXT_FILE}", exit_code=1, output=IGNORED_OUTPUT
    )
    world = a_world(git=FakeGit(stage=[refusal], status=[""], head_sha=[HEAD_SHA]))
    ctx, step_log = with_step_log(world.ctx)

    result = agent_prepare.writes(ctx)

    assert result is not None
    ((run_id, seq, n, lines),) = step_log.writes
    assert (run_id, seq, n) == (world.attempt.run_id, world.row.seq, world.attempt.n)
    assert result.log_path == str(Path(WORK_DIR) / "logs" / str(run_id) / f"{seq:03d}-{n}.log")
    assert f"  $ git -C {WORKTREE} add -A -- {CONTEXT_FILE}" in lines
    assert "  error · exit 1" in lines
    assert "  .orchestrator/merge" in lines
    assert "  hint: Use -f if you really want to add them." in lines
    assert result.output_ref == IGNORED_OUTPUT


def test_a_prepare_that_succeeds_writes_no_step_log() -> None:
    """The attempt's log is the harness's own once it runs; prepare only speaks on failure."""
    world = a_world(git=FakeGit(status=[""], head_sha=[HEAD_SHA]))
    ctx, step_log = with_step_log(world.ctx)

    assert agent_prepare.writes(ctx) is None
    assert step_log.writes == []


def test_the_recorder_lists_a_set_answer_one_sorted_path_per_line() -> None:
    recorder = GitRecorder(FakeGit(ignored=[frozenset({"b.md", "a.md"})]))

    recorder.ignored(Path(WORKTREE), ("a.md", "b.md"))

    assert recorder.lines[1:] == ["  a.md", "  b.md"]
