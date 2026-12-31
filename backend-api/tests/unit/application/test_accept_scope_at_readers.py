"""Each AD-17 reader asks for the accepts of its own row's frame (issue #2, review of PR #131,
2026-12-31; spine AD-17).

One case per reader, each seeded through `frame_accepts` rather than the Run-wide legacy list:
the accept was taken in one frame, and the same path read by the same reader in another frame
still stops, while the frame that took it lets it through. A reader that dropped the row's
frame would answer both frames alike, and one of the two assertions would fail.
"""

from __future__ import annotations

from pathlib import Path

from orchestrator.application.rules.protected_paths import FrameAnchors
from orchestrator.application.steps.git_commit import KIND as COMMIT_KIND
from orchestrator.application.steps.git_commit import GitCommitExecutor
from orchestrator.application.steps.git_merge import FROM_KEY
from orchestrator.application.steps.git_merge import KIND as MERGE_KIND
from orchestrator.application.steps.git_merge_edits import protected as merge_protected
from orchestrator.application.steps.git_push import GitPushExecutor
from orchestrator.application.use_cases.conversation_close import close_hits
from orchestrator.application.use_cases.record_trajectory import record_trajectory
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.values import StepResult
from tests.unit.application.steps import test_conversation_close_check as close
from tests.unit.application.writer_fixtures import EPIC_PLAN, a_world, an_attempt
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.trajectories import FakeTrajectoryRepository
from tests.unit.initiative_fixtures import a_run
from tests.unit.step_fixtures import (
    DEFAULT_BRANCH,
    WORKTREE,
    a_context,
    a_row,
    a_worktree,
    an_environment,
)
from tests.unit.test_git_merge_edits import DIFF, FROM_BRANCH, INITIATIVE_RUN, SPEC
from tests.unit.test_git_push_anchors import INITIATIVE, a_git, merge_row, push_row

TEST_FILE = "tests/a.py"
AGENTS = "backend-api/AGENTS.md"
MEMBER = "repos/member"
STORY_0, STORY_1 = "stories[0]", "stories[1]"
EPIC_0, EPIC_1 = "epics[0]", "epics[1]"


def in_frame(row: StepRun, frame: str | None) -> StepRun:
    return row.model_copy(update={"frame": frame})


def parked(result: StepResult | None) -> bool:
    return result is not None and result.park is not None and result.park.kind == "protected_path"


# ── git.commit, both call sites ─────────────────────────────────────────────


def commit(frame: str, *, workdir: str | None = None) -> StepResult:
    """A commit-guard in `frame` staging the frozen test, after an accept in `stories[0]`."""
    resolved = {"message": "story x (orchestrator)", **({"workdir": workdir} if workdir else {})}
    row = in_frame(a_row(kind=COMMIT_KIND, with_resolved=resolved, path=f"{frame}.commit"), frame)
    spelled = f"{workdir}/{TEST_FILE}" if workdir else TEST_FILE
    rule = FrameAnchors(
        git=FakeGit(), worktree=Path(WORKTREE), anchors=frozenset({spelled}), workdir=workdir or ""
    )
    ctx = a_context(
        row,
        git=FakeGit(status=[f" M {TEST_FILE}\n"]),
        protected_paths=rule,
        env=an_environment(frame_accepts={STORY_0: (spelled,)}),
    )
    return GitCommitExecutor().execute(ctx)


def test_a_commit_honours_the_accept_of_its_own_frame_only() -> None:
    assert commit(STORY_0).status == "done"
    assert parked(commit(STORY_1))


def test_a_workdir_commit_honours_the_accept_of_its_own_frame_only() -> None:
    assert commit(STORY_0, workdir=MEMBER).status == "done"
    assert parked(commit(STORY_1, workdir=MEMBER))


# ── the merge agent's edits ─────────────────────────────────────────────────


def merge_edits(frame: str) -> StepResult | None:
    row = a_row(kind=MERGE_KIND, with_resolved={FROM_KEY: FROM_BRANCH, "timeout_min": 5})
    git = FakeGit(merge_in_progress=[True], status=[f"M  {SPEC}"], diff=[DIFF, DIFF])
    env = an_environment(
        worktrees=(a_worktree(),), run=INITIATIVE_RUN, frame_accepts={EPIC_0: (SPEC,)}
    )
    ctx = a_context(in_frame(row, frame), git=git, env=env, resume="continue")
    return merge_protected(ctx, Path(WORKTREE))


def test_the_merge_edit_check_honours_the_accept_of_its_own_frame_only() -> None:
    assert merge_edits(EPIC_0) is None
    assert parked(merge_edits(EPIC_1))


# ── git.push to the default branch of a merge Run ───────────────────────────


def push(frame: str) -> StepResult:
    row = in_frame(push_row(), frame)
    env = an_environment(
        worktrees=(a_worktree(branch=DEFAULT_BRANCH, created_branch=False),),
        run=a_run(**INITIATIVE),
        plan_rows=(merge_row(), row),
        test_globs=("tests/**/*.py",),
        frame_accepts={EPIC_0: ("AGENTS.md",)},
    )
    git = a_git("AGENTS.md", head="agent's", source="spec's")
    return GitPushExecutor().execute(a_context(row, git=git, env=env))


def test_the_push_anchor_check_honours_the_accept_of_its_own_frame_only() -> None:
    assert push(EPIC_0).status == "done"
    assert parked(push(EPIC_1))


# ── the conversation close check ────────────────────────────────────────────


def closing(frame: str) -> tuple[str, ...]:
    world = close.a_closing_world()
    run = world.stored_run().model_copy(update={"frame_accepts": {EPIC_0: (AGENTS,)}})
    rows = world.ports.steps.list_for_run(run.id)
    row = in_frame(world.row("tech"), frame)
    return close_hits(close.a_git(), run, rows, row, world.attempts_of("tech"))


def test_the_close_check_honours_the_accept_of_its_own_frame_only() -> None:
    assert closing(EPIC_0) == ()
    assert closing(EPIC_1) == (AGENTS,)


# ── the trajectory's accepted list ──────────────────────────────────────────


def test_the_trajectory_lists_the_accepts_of_its_own_story_frame_only() -> None:
    accepts = {STORY_0: (TEST_FILE,), STORY_1: ("tests/b.py",), "": ("AGENTS.md",)}
    world = a_world(
        "running",
        EPIC_PLAN,
        statuses={f"{STORY_0}.build": "done", f"{STORY_0}.verify": "done"},
        frame_accepts=accepts,
    )
    an_attempt(world, f"{STORY_0}.build", n=1, status="done")
    store = FakeTrajectoryRepository()

    record_trajectory(
        world.run.id,
        STORY_0,
        runs=world.ports.runs,
        steps=world.ports.steps,
        attempts=world.ports.attempts,
        gate_records=world.ports.records,
        git=None,
        trajectories=store,
        clock=world.clock,
    )

    (trajectory,) = store.trajectories
    assert trajectory.gate_results.protected_paths.accepted == (TEST_FILE,)
