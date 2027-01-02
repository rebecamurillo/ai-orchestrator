"""The terminal poll's counter never writes back a Run that moved on during the fire (issue #145).

Decision 2027-01-01 (the lead, on #145): `_store` writes only `terminal_clean_polls`, over a
`get_for_update` read inside its unit of work, and only while that read is still `needs_you`
with `terminal_session` true.
"""

from __future__ import annotations

from typing import Any

from orchestrator.application.jobs.terminal_poll import TerminalPollPorts, run_terminal_poll
from orchestrator.domain.ports.workspace import Workspace
from tests.unit.application.test_terminal_poll import (
    DONE_FILE,
    HEAD,
    STORY_PATH,
    WORKTREE,
    a_parked_world,
)
from tests.unit.application.writer_fixtures import World
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.workspace import FakeWorkspace


def ports_where_the_run_moves_on_mid_fire(world: World, **update: Any) -> TerminalPollPorts:
    """A poll whose Run is changed by another writer after the fire read it, before it counts."""
    workspace = FakeWorkspace(WORKTREE, {STORY_PATH: DONE_FILE})

    def moving_workspace(_root: str | None) -> Workspace:
        stored = world.stored_run()
        world.ports.runs.runs[world.run.id] = stored.model_copy(update=update)  # type: ignore[attr-defined]
        return workspace

    git = FakeGit(status=[""], head_sha=[HEAD])
    return TerminalPollPorts(signal=world.signal_ports, git=git, workspace=moving_workspace)


def test_a_run_cancelled_during_the_fire_is_not_written_back_by_the_counter() -> None:
    world = a_parked_world()
    ports = ports_where_the_run_moves_on_mid_fire(world, status="cancelled", terminal_session=False)

    run_terminal_poll(ports)

    stored = world.stored_run()
    assert stored.status == "cancelled"
    assert stored.terminal_session is False
    assert stored.terminal_clean_polls == 0


def test_a_run_released_during_the_fire_gets_no_counter_write() -> None:
    world = a_parked_world()
    ports = ports_where_the_run_moves_on_mid_fire(world, terminal_session=False)

    run_terminal_poll(ports)

    stored = world.stored_run()
    assert stored.status == "needs_you"
    assert stored.terminal_session is False
    assert stored.terminal_clean_polls == 0
