"""An attempt names its log when it starts, not when it ends (issue #89 A10d, 2026-12-23).

The harness streams into `context.log_path` from its first line; the attempt row now carries
that path in its start half, so `GET …/attempts/{id}/log` reads a long turn while it runs.
Each test looks at the stored attempt from inside `wait`, while the process is still
"running", for the three places a harness is started: an `agent` row, a consult, and a
session turn.
"""

from __future__ import annotations

from orchestrator.application.steps.agent import AgentExecutor
from orchestrator.application.steps.context import log_path
from orchestrator.domain.entities.attempt import Attempt
from tests.unit.application.consult_fixtures import a_consult_world
from tests.unit.application.session_turn_fixtures import a_result, a_turn_world
from tests.unit.application.steps.agent_tail_fixtures import a_tail_world


def test_an_agent_attempt_is_stored_with_its_log_path_before_the_harness_ends() -> None:
    world = a_tail_world()
    seen: list[Attempt | None] = []
    world.harness.on_wait = lambda: seen.append(world.attempts.get(world.attempt.id))

    AgentExecutor().execute(world.ctx)

    [during] = seen
    assert during is not None
    assert during.ended_at is None
    assert during.log_path == str(log_path(world.ctx))


def test_a_consult_attempt_is_stored_with_its_log_path_before_the_senior_ends() -> None:
    world = a_consult_world()
    seen: list[Attempt | None] = []
    world.harness.on_wait = lambda: seen.append(world.attempts.get(world.attempt.id))

    AgentExecutor().execute(world.ctx)

    [during] = seen
    assert during is not None
    assert during.log_path == str(log_path(world.ctx))


def test_a_session_turn_is_stored_with_its_log_path_before_the_harness_ends() -> None:
    world = a_turn_world(results=[a_result(exit_code=0)])
    posted = world.post()
    seen: list[str | None] = []
    world.harness.on_wait = lambda: seen.append(world.attempt(posted.attempt_id).log_path)

    world.run(posted.attempt_id)

    run_id = world.session.world.run.id
    n = world.attempt(posted.attempt_id).n
    assert seen == [f"/work/logs/{run_id}/005-{n}.log"]
