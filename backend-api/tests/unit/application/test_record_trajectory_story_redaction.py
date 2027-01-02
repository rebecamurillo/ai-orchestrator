"""The trajectory's Story file carries none of the Run's Project values (issue #170 item 3).

The row is append-only and exported, so the Story file is redacted at write, in every form
`domain/redaction.redaction_forms` names; the instance credentials are removed by the
infrastructure writer (`test_secret_scrub.py`).
"""

from __future__ import annotations

from dataclasses import replace
from uuid import UUID

from orchestrator.application.use_cases import apply_step_result
from orchestrator.domain.redaction import REDACTION
from tests.unit.application.test_record_trajectory import BUILD, COMMIT_GUARD, _record, _world
from tests.unit.application.writer_fixtures import World, an_attempt
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.trajectories import FakeTrajectoryRepository

VALUE = "s3cr3t-value"
STORY = "specs/notifications/stories/1-x.md"


def _git() -> FakeGit:
    return FakeGit(
        head_sha=["ccc"],
        listings={("ccc", "specs/notifications/stories"): [STORY]},
        files={("ccc", STORY): f'status: done\nkey: {VALUE}\njson: "{VALUE}"\n'},
    )


def _built(world: World) -> None:
    an_attempt(
        world, BUILD, n=1, status="done", started_at=world.clock.now(), ended_at=world.clock.now()
    )


def test_the_stored_story_file_carries_no_project_value() -> None:
    world = _world()
    _built(world)
    asked: list[UUID] = []

    def run_values(run_id: UUID) -> tuple[str, ...]:
        asked.append(run_id)
        return (VALUE,)

    store = FakeTrajectoryRepository()
    ports = replace(world.ports, git=_git(), trajectories=store, run_values=run_values)
    row = next(s for s in ports.steps.list_for_run(world.run.id) if s.path == COMMIT_GUARD)

    apply_step_result._maybe_record_trajectory(ports, row)

    (trajectory,) = store.trajectories
    assert VALUE not in trajectory.story_file
    assert trajectory.story_file == f'status: done\nkey: {REDACTION}\njson: "{REDACTION}"\n'
    assert asked == [world.run.id]


def test_without_run_values_the_story_file_is_stored_as_committed() -> None:
    world = _world()
    _built(world)

    (trajectory,) = _record(world, git=_git()).trajectories

    assert VALUE in trajectory.story_file
