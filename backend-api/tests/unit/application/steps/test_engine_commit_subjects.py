"""Every commit an `agent` row writes names what it belongs to (issue #100, 2026-12-25).

The hub build branch read `wip: story  attempt 2 (interrupted)` then `orchestrator: prepare
story  attempt 2`: an epic's own spec gate, second attempt — the sweep committing the first
attempt's result, the prepare commit clearing it. That row sits inside the `epics.yaml` loop
and outside the `stories.yaml` one, so the plan gives it no story id, and two of the three
messages formatted the blank into the story sentence.

Covered here, through the executor: each commit kind the row writes (the WIP sweep at the hub
and in the member checkout, the prepare commit, the consult's sweep), in each dispatch it is
written in (a fresh redispatch at the root, a `workdir` dispatch into a member, an operator
`session` resume, a consult offer), for a row inside a story — named `story <id>` — and for
an epic row outside every story — named `step <path>`. No message has a blank where a name
goes. The story id each row carries is read off a plan of a hub-shaped fixture Template.
"""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path
from typing import Any

import pytest

from orchestrator.application.steps import agent_consult_tree, agent_workdir
from orchestrator.application.steps.agent import AgentExecutor
from orchestrator.application.templates.agent_row import STORY_ID_KEY
from orchestrator.application.templates.plan import plan_run
from orchestrator.application.templates.plan_model import ResolvedTree
from orchestrator.application.templates.validate import validate
from tests.unit.application.steps.agent_fixtures import (
    HEAD_SHA,
    SPEC_FOLDER,
    WORKTREE,
    World,
    a_gate_record,
    a_world,
    an_agent_row,
    an_attempt,
    resolved,
)
from tests.unit.application.templates import plan_fixtures as fixtures
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.templates import FakeTemplateVersionRepository

#: A hub-shaped fixture Template the test owns: an epic loop holding one agent row of the
#: epic's own and a story loop of agent rows (AGENTS.md hard rule 6: no shipped template).
HUB = """name: hub-shape
version: 1
inputs:
  project:           { type: project,    required: true }
  repository:        { type: repository, required: true }
  base_branch:       { type: string,     required: true }
  initiative_folder: { type: path,       required: true }
  harness:           { type: enum, values: [claude, codex, local], default: claude }
steps:
  - id: epics
    for_each: "{{initiative_folder}}/epics.yaml"
    as: epic
    bind: { spec_folder: "{{initiative_folder}}/{{epic.spec_folder}}" }
    steps:
      - id: spec-gate
        uses: agent
        with: { harness: "{{harness}}" }
        gate: liveness
      - id: stories
        for_each: "{{spec_folder}}/stories.yaml"
        as: story
        steps:
          - id: build
            uses: agent
            with: { harness: "{{harness}}", workdir: repos/member }
            gate: liveness
"""

EPIC_ROW = "epics[0].spec-gate"
STORY_ROW = "epics[0].stories[0].build"
#: The first story of `plan_fixtures.four_stories("4")`.
STORY = "4-1"

WORKDIR = "repos/member"
MEMBER = f"{WORKTREE}/{WORKDIR}"
GATE_RESULT = f"{SPEC_FOLDER}/spec-gate-result.md"
#: The first attempt's result, still modified at the hub: what the sweep commits, and the
#: tracked file the spec gate's prepare phase removes and commits.
DIRTY_HUB = f" M {GATE_RESULT}\n"


def _planned_story_ids() -> dict[str, str | None]:
    parsed = validate(HUB, templates=FakeTemplateVersionRepository([])).template
    assert parsed is not None
    plan = plan_run(
        ResolvedTree(root=parsed),
        fixtures.initiative_inputs(),
        git=fixtures.initiative_git(),
        base_dir=fixtures.BASE,
        bmad_version=fixtures.BMAD_VERSION,
    )
    return {row.path: row.with_resolved.get(STORY_ID_KEY) for row in plan.rows}


PLANNED = _planned_story_ids()

#: `(row path, the subject its commits carry)` for the two placements a row can have.
PLACEMENTS = (
    pytest.param(STORY_ROW, f"story {STORY}", id="story-row"),
    pytest.param(EPIC_ROW, f"step {EPIC_ROW}", id="epic-row"),
)


def test_the_plan_gives_a_story_row_its_id_and_an_epic_row_none() -> None:
    assert PLANNED[STORY_ROW] == STORY
    assert PLANNED["epics[1].stories[3].build"] == "5-4"
    assert PLANNED[EPIC_ROW] is None
    assert PLANNED["epics[1].spec-gate"] is None


def _placed(world: World, path: str) -> World:
    """The world's row moved to `path`, carrying the story id the plan gave that row."""
    story_id = PLANNED[path]
    current = world.ctx.row
    row = current.model_copy(
        update={
            "path": path,
            "story_id": story_id,
            "with_resolved": {**current.with_resolved, STORY_ID_KEY: story_id},
        }
    )
    world.ctx = replace(world.ctx, row=row, with_resolved=row.with_resolved)
    return world


def _spec_gate(**over: Any) -> dict[str, Any]:
    """The row's `with`, as a spec gate declaring its result file, so prepare has a write."""
    return resolved(expect={"files": [GATE_RESULT]}, **over)


def _a_redispatch(path: str, *, workdir: str = "", **over: Any) -> World:
    row = an_agent_row()
    world = a_world(
        with_resolved=_spec_gate(workdir=workdir),
        files={GATE_RESULT: "status: blocked\n"},
        previous=an_attempt(row, 1, end_sha=HEAD_SHA, status="error"),
        **over,
    )
    gate_row = world.row.model_copy(update={"role": "spec-gate"})
    world.ctx = replace(world.ctx, row=gate_row)
    return _placed(world, path)


def _messages(world: World) -> list[str]:
    return [str(call[1]) for call in world.git.called("commit")]


def _assert_named(messages: list[str], subject: str) -> None:
    assert messages
    for message in messages:
        assert "  " not in message, message
        assert subject in message, message


@pytest.mark.parametrize(("path", "subject"), PLACEMENTS)
def test_a_root_redispatch_names_the_row_in_its_wip_and_prepare_commits(
    path: str, subject: str
) -> None:
    world = _a_redispatch(path, git=FakeGit(statuses={WORKTREE: DIRTY_HUB}, head_sha=[HEAD_SHA]))

    AgentExecutor().execute(world.ctx)

    assert _messages(world) == [
        f"wip: {subject} attempt 2 (interrupted)",
        f"orchestrator: prepare {subject} attempt 2",
    ]
    _assert_named(_messages(world), subject)


@pytest.mark.parametrize(("path", "subject"), PLACEMENTS)
def test_a_session_resume_names_the_row_in_its_wip_and_prepare_commits(
    path: str, subject: str
) -> None:
    """An operator `session` resume writes only the archives' moves — a spec gate's cleared
    result among them — but commits them under the same subject as a fresh dispatch."""
    resume = a_gate_record(an_agent_row(), "retry", {"mode": "session", "text": "go on"})
    world = _a_redispatch(
        path, git=FakeGit(statuses={WORKTREE: DIRTY_HUB}, head_sha=[HEAD_SHA]), resume=resume
    )

    AgentExecutor().execute(world.ctx)

    assert _messages(world) == [
        f"wip: {subject} attempt 2 (interrupted)",
        f"orchestrator: prepare {subject} attempt 2",
    ]
    _assert_named(_messages(world), subject)


@pytest.mark.parametrize(("path", "subject"), PLACEMENTS)
def test_a_workdir_redispatch_names_the_row_in_both_trees_wip_commits(
    path: str, subject: str
) -> None:
    git = FakeGit(
        heads={MEMBER: [HEAD_SHA], WORKTREE: [HEAD_SHA]},
        statuses={MEMBER: " M src/thing.py\n", WORKTREE: DIRTY_HUB},
        changes={MEMBER: (), WORKTREE: ()},
    )
    world = _a_redispatch(path, git=git, workdir=WORKDIR)

    AgentExecutor().execute(world.ctx)

    wip = f"wip: {subject} attempt 2 (interrupted)"
    assert world.git.called("commit") == [
        (Path(WORKTREE), wip, WORKDIR),
        (Path(WORKTREE), wip),
        (Path(WORKTREE), f"orchestrator: prepare {subject} attempt 2"),
    ]
    _assert_named(_messages(world), subject)


@pytest.mark.parametrize(("path", "subject"), PLACEMENTS)
@pytest.mark.parametrize("workdir", ["", WORKDIR], ids=["root", "workdir"])
def test_a_consult_offer_names_the_row_in_its_sweep(path: str, subject: str, workdir: str) -> None:
    git = FakeGit(
        heads={MEMBER: [HEAD_SHA], WORKTREE: [HEAD_SHA]},
        statuses={MEMBER: " M src/thing.py\n", WORKTREE: DIRTY_HUB},
    )
    world = _placed(a_world(git=git, with_resolved=resolved(workdir=workdir)), path)

    agent_consult_tree.sweep_and_snapshot(world.ctx, 3)

    assert set(_messages(world)) == {f"wip: {subject} attempt 3 (consult)"}
    assert len(_messages(world)) == (2 if workdir else 1)
    _assert_named(_messages(world), subject)


@pytest.mark.parametrize("blank", ["", "  ", None])
def test_a_blank_story_id_takes_the_step_sentence(blank: str | None) -> None:
    world = a_world(with_resolved=resolved(story_id=blank))

    message = agent_workdir.commit_message(
        world.ctx, agent_workdir.WIP_MESSAGE, agent_workdir.WIP_STEP_MESSAGE, 2
    )

    assert message == f"wip: step {world.row.path} attempt 2 (interrupted)"
