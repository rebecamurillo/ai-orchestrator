"""An accept covers the diff it was given for, wherever that diff is read again (issue #2,
review of PR #131, 2026-12-31; spine AD-17).

An epic-level `git.commit` (`epics[i].commit-e2e`) reads its frame with every row under
`epics[i]`, so its agent ranges are the stories' ranges too (`walk_frame.read_frame`). The
accepts of those story frames therefore hold there; an accept taken in another epic's story,
or a path nobody accepted, still parks. A reader that checks only its own work stays exact: an
epic-level accept does not reach a story's agent tail.

Every context is the one the walker hands over (`use_cases.walk.run_row` with a recording
executor), on a fixture plan this module owns, then fed to the real executor it would reach.
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import replace
from typing import Any

import pytest

from orchestrator.application.rules.protected_paths import accepted_under
from orchestrator.application.steps import StepContext, StepPorts, agent_tail
from orchestrator.application.steps.context import RunEnvironment
from orchestrator.application.steps.git_commit import GitCommitExecutor
from orchestrator.application.steps.registry import EXECUTORS, register
from orchestrator.application.use_cases.walk import WalkPorts, run_row
from orchestrator.domain.ids import new_id
from orchestrator.domain.ports.git import Change
from orchestrator.domain.statuses import StepStatus
from orchestrator.domain.values import StepResult
from tests.unit.application.writer_fixtures import World, a_world, an_attempt
from tests.unit.fakes.clock import EPOCH, FakeClock
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.step_log import FakeStepLog

WORK_DIR = "/work"
WORKTREE = "/work/acme/widgets/wt/initiative"
MESSAGE = "epic 1: e2e (orchestrator)"
MEMBER = "repos/member"
TEST_A = "tests/a.py"
TEST_B = "tests/b.py"
START, END = "1" * 40, "2" * 40

E0 = "epics[0]"
E0_S0 = "epics[0].stories[0]"
E1_S0 = "epics[1].stories[0]"
E0_S0_BUILD = f"{E0_S0}.build"
E0_COMMIT = f"{E0}.commit-e2e"

#: Two epics, a story each, and the epic-level commit that re-reads the story's range.
PLAN: tuple[tuple[str, str], ...] = (
    ("checkout", "git.worktree"),
    (E0_S0_BUILD, "agent"),
    (f"{E0_S0}.commit-guard", "git.commit"),
    (E0_COMMIT, "git.commit"),
    (f"{E1_S0}.build", "agent"),
    ("epics[1].commit-e2e", "git.commit"),
)

DONE: dict[str, StepStatus] = {
    "checkout": "done",
    E0_S0_BUILD: "done",
    f"{E0_S0}.commit-guard": "done",
}


class Recording:
    """An executor that answers `done` and keeps the context it was handed."""

    def __init__(self) -> None:
        self.seen: list[StepContext] = []

    def execute(self, ctx: StepContext) -> StepResult:
        self.seen.append(ctx)
        return StepResult(status="done", gate=ctx.row.gate)


@pytest.fixture(autouse=True)
def recording() -> Iterator[Recording]:
    kept = dict(EXECUTORS)
    EXECUTORS.clear()
    seen = Recording()
    for kind in ("agent", "git.worktree", "git.commit"):
        register(kind, seen)
    yield seen
    EXECUTORS.clear()
    EXECUTORS.update(kept)


def an_environment(frame_accepts: dict[str, tuple[str, ...]]) -> RunEnvironment:
    return RunEnvironment(
        run_id=new_id(),
        project_slug="acme",
        repository_slug="widgets",
        repository_url="https://github.com/acme/widgets.git",
        default_branch="main",
        bmad_version="6.11.0",
        spec_folder=None,
        frame_accepts=frame_accepts,
    )


def a_run(on: str, frozen: tuple[str, ...], resolved: dict[str, dict[str, Any]]) -> World:
    """The story's build ran once over `START..END` and froze `frozen`; `on` is running."""
    statuses = {**DONE, on: "running"}
    world = a_world("running", PLAN, statuses, resolved, worktree_path=WORKTREE)
    an_attempt(
        world,
        E0_S0_BUILD,
        n=1,
        status="done",
        start_sha=START,
        end_sha=END,
        frozen_test_files=frozen,
    )
    if on != E0_S0_BUILD:
        an_attempt(world, on, n=1)
    return world


def walked(
    world: World, on: str, recording: Recording, environment: RunEnvironment, ranges: FakeGit
) -> StepContext:
    """The walker's context for `on`; `ranges` is the git the frame's ranges are diffed with."""
    ports = WalkPorts(
        writers=world.ports,
        step=StepPorts(
            git=ranges,
            clock=FakeClock(EPOCH),
            work_dir=WORK_DIR,
            run_env=environment,
            step_log=FakeStepLog(WORK_DIR),
        ),
    )
    run_row(ports, world.run.id, world.row(on).seq)
    return recording.seen[-1]


def touched(*paths: str) -> FakeGit:
    return FakeGit(diff_changes=[tuple(Change(path=path, kind="modified") for path in paths)])


def epic_commit(
    recording: Recording,
    frame_accepts: dict[str, tuple[str, ...]],
    *,
    story_touched: tuple[str, ...] = (TEST_A,),
    frozen: tuple[str, ...] = (TEST_A, TEST_B),
    workdir: str | None = None,
) -> StepResult:
    """`epics[0].commit-e2e` through the real executor, with the story's range re-read."""
    resolved: dict[str, Any] = {"message": MESSAGE}
    if workdir:
        resolved["workdir"] = workdir
    world = a_run(E0_COMMIT, frozen, {E0_COMMIT: resolved})
    ctx = walked(
        world, E0_COMMIT, recording, an_environment(frame_accepts), touched(*story_touched)
    )
    staged = FakeGit(status=[" M src/app.py\n"], status_ignoring_submodules=[" M src/app.py\n"])
    return GitCommitExecutor().execute(replace(ctx, ports=replace(ctx.ports, git=staged)))


def assert_parked(result: StepResult | None, *paths: str) -> None:
    assert result is not None
    assert result.park is not None
    assert result.park.kind == "protected_path"
    assert result.payload is not None
    assert [hit["path"] for hit in result.payload["hits"]] == list(paths)


# ── the rule ────────────────────────────────────────────────────────────────


def test_a_nested_lookup_adds_the_accepts_of_every_scope_under_the_frame() -> None:
    scoped = {
        E0_S0: (TEST_A,),
        "epics[0].stories[10]": (TEST_B,),
        E0: ("docs/e.md",),
        E1_S0: ("tests/c.py",),
        "epics[00]": ("tests/d.py",),
        "": ("AGENTS.md",),
    }

    assert accepted_under(("old.py",), scoped, E0) == ("old.py", "docs/e.md", TEST_A, TEST_B)
    assert accepted_under((), scoped, E0_S0) == (TEST_A,)


def test_outside_any_loop_the_nested_lookup_is_the_exact_one() -> None:
    scoped = {E0_S0: (TEST_A,), "": ("AGENTS.md",)}

    assert accepted_under(("old.py",), scoped, None) == ("old.py", "AGENTS.md")


def test_a_file_accepted_in_two_nested_scopes_is_named_once() -> None:
    scoped = {E0_S0: (TEST_A,), "epics[0].stories[1]": (TEST_A,)}

    assert accepted_under((TEST_A,), scoped, E0) == (TEST_A,)


def test_the_environment_answers_the_nested_lookup_for_a_frame() -> None:
    env = replace(an_environment({E0_S0: (TEST_A,), E1_S0: (TEST_B,)}), accepted_paths=("o.py",))

    assert env.accepted_under(E0) == ("o.py", TEST_A)


# ── the defect: the epic-level commit re-reads an accepted story diff ───────


def test_a_story_accept_holds_at_the_epic_level_commit_that_re_reads_the_story(
    recording: Recording,
) -> None:
    result = epic_commit(recording, {E0_S0: (TEST_A,)})

    assert result.status == "done"


def test_a_story_accept_holds_at_an_epic_level_commit_in_a_workdir(
    recording: Recording,
) -> None:
    member_test = f"{MEMBER}/{TEST_A}"

    result = epic_commit(recording, {E0_S0: (member_test,)}, frozen=(member_test,), workdir=MEMBER)

    assert result.status == "done"


# ── guards: what the epic-level commit still stops on ───────────────────────


def test_the_epic_level_commit_still_parks_on_an_anchor_nobody_accepted(
    recording: Recording,
) -> None:
    result = epic_commit(recording, {E0_S0: (TEST_A,)}, story_touched=(TEST_A, TEST_B))

    assert result.status == "error"
    assert_parked(result, TEST_B)


def test_an_accept_in_another_epics_story_does_not_cover_this_epics_commit(
    recording: Recording,
) -> None:
    result = epic_commit(recording, {E1_S0: (TEST_A,)})

    assert result.status == "error"
    assert_parked(result, TEST_A)


def test_an_epic_level_accept_does_not_reach_a_storys_agent_tail(recording: Recording) -> None:
    world = a_run(E0_S0_BUILD, (TEST_A,), {})
    ctx = walked(world, E0_S0_BUILD, recording, an_environment({E0: (TEST_A,)}), FakeGit())
    tree = FakeGit(status=[""], diff_changes=[(Change(path=TEST_A, kind="modified"),)])
    ctx = replace(ctx, ports=replace(ctx.ports, git=tree))

    result = agent_tail.protected(ctx, ctx.attempt, "story done")

    assert_parked(result, TEST_A)
