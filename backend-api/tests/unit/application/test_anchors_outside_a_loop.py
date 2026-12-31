"""AD-17's anchors for `agent` and `git.commit` rows outside any `for_each` (issue #120).

Issue #120, owner decision 2026-12-31 (option b): a row outside a loop is checked like a row
inside one. An `agent` row stops `protected_path` on `SPEC.md`, `stories.yaml`, `epics.yaml` or
any `AGENTS.md`; a `git.commit` row applies the same rule; on the `auto` lane a `git.commit`
lets through exactly the `writes` the `agent` rows that ran since the previous `git.commit`
declared, and nothing else; the `interactive` lane keeps ruling R1.

Every context is the one the walker hands over (`use_cases.walk.run_row` with a recording
executor), on a fixture plan this module owns, then fed to the real executor it would reach.
"""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import replace
from typing import Any

import pytest

from orchestrator.application.rules.protected_paths import FrameAnchors
from orchestrator.application.steps import StepContext, StepPorts, agent_tail
from orchestrator.application.steps.context import RunEnvironment
from orchestrator.application.steps.git_commit import GitCommitExecutor
from orchestrator.application.steps.registry import EXECUTORS, register
from orchestrator.application.use_cases.walk import WalkPorts, run_row
from orchestrator.domain.ids import new_id
from orchestrator.domain.statuses import StepStatus
from orchestrator.domain.values import StepResult
from tests.unit.application.writer_fixtures import World, a_world, an_attempt
from tests.unit.fakes.clock import EPOCH, FakeClock
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.step_log import FakeStepLog

WORK_DIR = "/work"
WORKTREE = "/work/acme/widgets/wt/fix-x"
SPEC_FOLDER = "specs/demo"
FOLDER, SLUG = "initiatives", "demo"
ISSUE_FOLDER = "_bmad-output/issues/9"
MESSAGE = {"message": "story x: commit (orchestrator)"}

#: An `auto` Run with no loop: `repo-init`'s shape, owned here.
AUTO_PLAN: tuple[tuple[str, str], ...] = (
    ("checkout", "git.worktree"),
    ("context", "agent"),
    ("commit", "git.commit"),
    ("build", "agent"),
    ("commit-2", "git.commit"),
)

#: An `interactive` spec Run with no loop: a conversation, an agent, a commit.
SPEC_PLAN: tuple[tuple[str, str], ...] = (
    ("talk", "conversation"),
    ("gate", "agent"),
    ("commit", "git.commit"),
)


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
    for kind in ("agent", "git.worktree", "git.commit", "conversation"):
        register(kind, seen)
    yield seen
    EXECUTORS.clear()
    EXECUTORS.update(kept)


def an_environment(**over: object) -> RunEnvironment:
    fields: dict[str, object] = {
        "run_id": new_id(),
        "project_slug": "acme",
        "repository_slug": "widgets",
        "repository_url": "https://github.com/acme/widgets.git",
        "default_branch": "main",
        "bmad_version": "6.11.0",
        "spec_folder": SPEC_FOLDER,
    }
    fields.update(over)
    return RunEnvironment(**fields)  # type: ignore[arg-type]


def walked(
    world: World, path: str, recording: Recording, environment: RunEnvironment
) -> StepContext:
    """The context the walker resolves for `path`, which must hold a running attempt."""
    ports = WalkPorts(
        writers=world.ports,
        step=StepPorts(
            git=FakeGit(),
            clock=FakeClock(EPOCH),
            work_dir=WORK_DIR,
            run_env=environment,
            step_log=FakeStepLog(WORK_DIR),
        ),
    )
    run_row(ports, world.run.id, world.row(path).seq)
    return recording.seen[-1]


def with_tree(ctx: StepContext, porcelain: str) -> StepContext:
    """The walker's context over a worktree whose `git status` answers `porcelain`."""
    git = FakeGit(status=[porcelain], status_ignoring_submodules=[porcelain])
    return replace(ctx, ports=replace(ctx.ports, git=git))


def a_run(
    plan: tuple[tuple[str, str], ...],
    statuses: dict[str, StepStatus],
    resolved: dict[str, dict[str, Any]],
    on: str,
    **over: Any,
) -> World:
    world = a_world(
        "running", plan, {**statuses, on: "running"}, resolved, worktree_path=WORKTREE, **over
    )
    an_attempt(world, on, n=1)
    return world


def commit_on(  # noqa: PLR0913 — the plan, its state, the row and the tree it stages
    recording: Recording,
    plan: tuple[tuple[str, str], ...],
    statuses: dict[str, StepStatus],
    resolved: dict[str, dict[str, Any]],
    on: str,
    *,
    porcelain: str,
    environment: RunEnvironment | None = None,
    **over: Any,
) -> StepResult:
    world = a_run(plan, statuses, {**resolved, on: MESSAGE}, on, **over)
    ctx = walked(world, on, recording, environment or an_environment())
    return GitCommitExecutor().execute(with_tree(ctx, porcelain))


def tail_on(
    recording: Recording,
    world: World,
    on: str,
    porcelain: str,
    environment: RunEnvironment | None = None,
) -> StepResult | None:
    ctx = with_tree(walked(world, on, recording, environment or an_environment()), porcelain)
    return agent_tail.protected(ctx, ctx.attempt, "story done")


def assert_parked(result: StepResult | None, *paths: str) -> None:
    assert result is not None
    assert result.park is not None
    assert result.park.kind == "protected_path"
    assert result.payload is not None
    assert [hit["path"] for hit in result.payload["hits"]] == list(paths)


DONE: dict[str, StepStatus] = {"checkout": "done"}
INTERACTIVE: dict[str, Any] = {
    "lane": "interactive",
    "inputs": {"initiative_folder": FOLDER, "slug": SLUG},
}
TALK: dict[str, dict[str, Any]] = {"talk": {"writes": ["epics.yaml", "*/SPEC.md"]}}


# ── case 1: the walker binds the rule outside a loop ────────────────────────


def test_an_agent_row_outside_a_loop_is_handed_the_runs_anchor_rule(
    recording: Recording,
) -> None:
    world = a_run(AUTO_PLAN, DONE, {}, "context")

    context = walked(world, "context", recording, an_environment())

    assert isinstance(context.ports.protected_paths, FrameAnchors)
    assert context.ports.run_env is not None
    assert f"{SPEC_FOLDER}/SPEC.md" in context.ports.run_env.anchors
    assert f"{SPEC_FOLDER}/stories.yaml" in context.ports.run_env.anchors


# ── case 2: a `git.commit` outside a loop parks on an anchor ────────────────


def test_a_commit_outside_a_loop_parks_on_the_spec_folders_stories_file(
    recording: Recording,
) -> None:
    result = commit_on(
        recording, AUTO_PLAN, DONE, {}, "commit", porcelain=f"?? {SPEC_FOLDER}/stories.yaml\n"
    )

    assert result.status == "error"
    assert_parked(result, f"{SPEC_FOLDER}/stories.yaml")


def test_a_commit_outside_a_loop_parks_on_an_agents_md(recording: Recording) -> None:
    result = commit_on(recording, AUTO_PLAN, DONE, {}, "commit", porcelain="?? sub/AGENTS.md\n")

    assert result.status == "error"
    assert_parked(result, "sub/AGENTS.md")


# ── case 3: an `agent` outside a loop parks on a spec anchor ────────────────


def test_an_agent_outside_a_loop_that_modified_the_spec_parks(recording: Recording) -> None:
    world = a_run(AUTO_PLAN, DONE, {}, "context")

    result = tail_on(recording, world, "context", f" M {SPEC_FOLDER}/SPEC.md\n")

    assert_parked(result, f"{SPEC_FOLDER}/SPEC.md")


# ── case 4: the interactive lane outside a loop (R1) ────────────────────────


def test_an_interactive_agent_outside_a_loop_parks_on_a_spec_in_the_initiative_folder(
    recording: Recording,
) -> None:
    world = a_run(SPEC_PLAN, {"talk": "done"}, TALK, "gate", **INTERACTIVE)

    result = tail_on(
        recording,
        world,
        "gate",
        f" M {FOLDER}/{SLUG}/a/SPEC.md\n",
        an_environment(spec_folder=None),
    )

    assert_parked(result, f"{FOLDER}/{SLUG}/a/SPEC.md")


def test_an_interactive_commit_after_the_conversation_commits_what_it_declared(
    recording: Recording,
) -> None:
    result = commit_on(
        recording,
        SPEC_PLAN,
        {"talk": "done", "gate": "done"},
        TALK,
        "commit",
        porcelain=f"?? {FOLDER}/{SLUG}/a/SPEC.md\n",
        environment=an_environment(spec_folder=None),
        **INTERACTIVE,
    )

    assert result.status == "done"


def test_an_interactive_commit_outside_a_loop_parks_on_a_spec_outside_its_folder(
    recording: Recording,
) -> None:
    result = commit_on(
        recording,
        SPEC_PLAN,
        {"talk": "done", "gate": "done"},
        TALK,
        "commit",
        porcelain=f"?? {FOLDER}/{SLUG}/a/SPEC.md\n?? {FOLDER}/other/SPEC.md\n",
        environment=an_environment(spec_folder=None),
        **INTERACTIVE,
    )

    assert result.status == "error"
    assert_parked(result, f"{FOLDER}/other/SPEC.md")


def test_an_interactive_commit_outside_a_loop_parks_on_an_agents_md(
    recording: Recording,
) -> None:
    result = commit_on(
        recording,
        SPEC_PLAN,
        {"talk": "done", "gate": "done"},
        TALK,
        "commit",
        porcelain=f"?? {FOLDER}/{SLUG}/AGENTS.md\n",
        environment=an_environment(spec_folder=None),
        **INTERACTIVE,
    )

    assert result.status == "error"
    assert_parked(result, f"{FOLDER}/{SLUG}/AGENTS.md")


# ── cases 5, 6: what must keep working ──────────────────────────────────────


def test_an_issue_runs_agent_writing_its_own_issue_folder_does_not_park(
    recording: Recording,
) -> None:
    world = a_run(AUTO_PLAN, DONE, {}, "context", inputs={"issue_folder": ISSUE_FOLDER})

    result = tail_on(
        recording,
        world,
        "context",
        f"?? {ISSUE_FOLDER}/SPEC.md\n?? {ISSUE_FOLDER}/stories.yaml\n",
        an_environment(spec_folder=None),
    )

    assert result is None


def test_a_spec_runs_gate_row_writing_its_gate_result_does_not_park(
    recording: Recording,
) -> None:
    world = a_run(SPEC_PLAN, {"talk": "done"}, TALK, "gate", **INTERACTIVE)

    result = tail_on(
        recording,
        world,
        "gate",
        f"?? {FOLDER}/{SLUG}/gate-result.md\n",
        an_environment(spec_folder=None),
    )

    assert result is None


# ── cases 7 to 9: owner decision (b), auto lane ────────────────────────────────

WRITES_AGENTS: dict[str, dict[str, Any]] = {"context": {"writes": ["AGENTS.md"]}}


def test_a_commit_lets_through_the_agents_md_the_agent_before_it_declared(
    recording: Recording,
) -> None:
    result = commit_on(
        recording,
        AUTO_PLAN,
        {**DONE, "context": "done"},
        WRITES_AGENTS,
        "commit",
        porcelain="?? AGENTS.md\n",
    )

    assert result.status == "done"


def test_a_commit_parks_on_an_undeclared_anchor_staged_beside_a_declared_one(
    recording: Recording,
) -> None:
    result = commit_on(
        recording,
        AUTO_PLAN,
        {**DONE, "context": "done"},
        WRITES_AGENTS,
        "commit",
        porcelain=f"?? AGENTS.md\n?? {SPEC_FOLDER}/SPEC.md\n",
    )

    assert result.status == "error"
    assert_parked(result, f"{SPEC_FOLDER}/SPEC.md")


def test_a_writes_declared_before_an_earlier_commit_does_not_carry_over(
    recording: Recording,
) -> None:
    result = commit_on(
        recording,
        AUTO_PLAN,
        {**DONE, "context": "done", "commit": "done", "build": "done"},
        {**WRITES_AGENTS, "commit": MESSAGE},
        "commit-2",
        porcelain="?? AGENTS.md\n",
    )

    assert result.status == "error"
    assert_parked(result, "AGENTS.md")


# ── case 10: on the interactive lane an agent's `writes` lets nothing through ──


def test_an_interactive_commit_ignores_an_agent_rows_writes(recording: Recording) -> None:
    result = commit_on(
        recording,
        SPEC_PLAN,
        {"talk": "done", "gate": "done"},
        {
            "talk": {"writes": ["*/SPEC.md"]},
            "gate": {"writes": [f"{FOLDER}/{SLUG}/epics.yaml"]},
        },
        "commit",
        porcelain=f"?? {FOLDER}/{SLUG}/epics.yaml\n",
        environment=an_environment(spec_folder=None),
        **INTERACTIVE,
    )

    assert result.status == "error"
    assert_parked(result, f"{FOLDER}/{SLUG}/epics.yaml")


# ── cases 11 to 14: review of issue #120 (2026-12-31) ───────────────────────

LOOP_PLAN: tuple[tuple[str, str], ...] = (
    ("checkout", "git.worktree"),
    ("stories[0].dev", "agent"),
    ("stories[0].commit", "git.commit"),
)


def test_an_interactive_agent_that_declares_writes_still_parks_on_the_file_it_wrote(
    recording: Recording,
) -> None:
    """Issue #120, 2026-12-31: R1 stays — an `agent` row's own `writes` exempts nothing."""
    world = a_run(
        SPEC_PLAN,
        {"talk": "done"},
        {**TALK, "gate": {"writes": ["AGENTS.md"]}},
        "gate",
        **INTERACTIVE,
    )

    result = tail_on(recording, world, "gate", " M AGENTS.md\n", an_environment(spec_folder=None))

    assert_parked(result, "AGENTS.md")


def test_an_in_loop_commit_lets_through_what_the_agent_before_it_declared(
    recording: Recording,
) -> None:
    """Issue #120, 2026-12-31: the exemption holds for every `git.commit` row of the auto lane."""
    declared = {"stories[0].dev": {"writes": ["AGENTS.md"]}}

    done = commit_on(
        recording,
        LOOP_PLAN,
        {**DONE, "stories[0].dev": "done"},
        declared,
        "stories[0].commit",
        porcelain="?? AGENTS.md\n",
    )
    parked = commit_on(
        recording,
        LOOP_PLAN,
        {**DONE, "stories[0].dev": "done"},
        declared,
        "stories[0].commit",
        porcelain=f"?? AGENTS.md\n?? {SPEC_FOLDER}/SPEC.md\n",
    )

    assert done.status == "done"
    assert parked.status == "error"
    assert_parked(parked, f"{SPEC_FOLDER}/SPEC.md")


@pytest.mark.parametrize("lent_by", ["skipped", "planned"])
def test_a_declaring_agent_row_that_did_not_run_lends_nothing_to_the_commit(
    recording: Recording, lent_by: StepStatus
) -> None:
    """Issue #120, 2026-12-31: only an agent row that ran gives its `writes` to the commit."""
    result = commit_on(
        recording,
        AUTO_PLAN,
        {**DONE, "context": lent_by},
        WRITES_AGENTS,
        "commit",
        porcelain="?? AGENTS.md\n",
    )

    assert result.status == "error"
    assert_parked(result, "AGENTS.md")


def test_a_rename_to_a_declared_path_still_parks_on_the_anchor_it_left(
    recording: Recording,
) -> None:
    """Issue #120, 2026-12-31: declaring the new path does not clear the old, anchor path."""
    result = commit_on(
        recording,
        AUTO_PLAN,
        {**DONE, "context": "done"},
        {"context": {"writes": ["docs/notes.md"]}},
        "commit",
        porcelain="R  AGENTS.md -> docs/notes.md\n",
    )

    assert result.status == "error"
    assert_parked(result, "AGENTS.md")
