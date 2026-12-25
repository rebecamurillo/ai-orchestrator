"""The prepare commit of a row with no story behind it names the row (issue #89 A10e,
2026-12-23): a gate or retro row read `orchestrator: prepare story  attempt 1`, with a blank
where the id goes. A row with a story id keeps its sentence."""

from __future__ import annotations

from pathlib import Path

from orchestrator.application.steps.agent import AgentExecutor
from orchestrator.application.steps.agent_prepare import PREPARE_MESSAGE, PREPARE_STEP_MESSAGE
from orchestrator.application.steps.context import ProjectContext
from tests.unit.application.steps.agent_fixtures import (
    HEAD_SHA,
    ROW_PATH,
    SPEC_FOLDER,
    WORKTREE,
    World,
    a_world,
    resolved,
)
from tests.unit.fakes.git import FakeGit

CONTEXT_FILE = f"{SPEC_FOLDER}/project-context.md"


def prepared(story_id: str | None) -> World:
    world = a_world(
        with_resolved=resolved(story_id=story_id),
        project=ProjectContext(context_text="ctx"),
        git=FakeGit(status=[f"A  {CONTEXT_FILE}", ""], head_sha=[HEAD_SHA]),
    )
    AgentExecutor().execute(world.ctx)
    return world


def test_a_row_with_no_story_id_names_its_path() -> None:
    for blank in ("", None):
        world = prepared(blank)

        assert world.git.called("commit") == [
            (Path(WORKTREE), PREPARE_STEP_MESSAGE.format(path=ROW_PATH, n=1))
        ]
        assert (
            world.git.called("commit")[0][1] == f"orchestrator: prepare step {ROW_PATH} attempt 1"
        )


def test_a_row_with_a_story_id_keeps_the_story_sentence() -> None:
    world = prepared("4-1")

    assert world.git.called("commit") == [(Path(WORKTREE), PREPARE_MESSAGE.format(id="4-1", n=1))]
