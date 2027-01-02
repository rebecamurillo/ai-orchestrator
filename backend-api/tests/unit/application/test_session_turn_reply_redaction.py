"""A stored session reply carries none of the Run's Project values (issue #163; AD-34).

`commit_turn` stores `reply.md` as `attempt.reply`, which the session view, the initiative
detail and MCP `last_reply` return. The Project's values are replaced before the reply is
capped, so the cap never leaves part of a value. A Project with no values stores the reply
byte for byte.
"""

from __future__ import annotations

import json
from dataclasses import dataclass, replace
from uuid import UUID

from orchestrator.application.rules.session import REPLY_FILE, REPLY_LIMIT
from orchestrator.application.steps.context import ProjectContext, RunEnvironment
from orchestrator.domain.entities.attempt import Attempt
from orchestrator.domain.redaction import REDACTION
from tests.unit.application.session_fixtures import WORKTREE
from tests.unit.application.session_turn_fixtures import TurnWorld, a_turn_world

VALUE = "s3cr3t-value"
QUOTED = 'pa"ss-163'


@dataclass
class ValuedTurnWorld(TurnWorld):
    """A turn whose Run environment carries the Project's decrypted variables."""

    env_vars: dict[str, str] | None = None

    def _environment(self, run_id: UUID) -> RunEnvironment:
        environment = super()._environment(run_id)
        return replace(environment, project=ProjectContext(env_vars=self.env_vars or {}))


def with_values(**env_vars: str) -> ValuedTurnWorld:
    world = a_turn_world()
    return ValuedTurnWorld(session=world.session, harness=world.harness, env_vars=env_vars)


def replied(world: TurnWorld, reply: str) -> Attempt:
    turn = world.attempt(world.post().attempt_id)
    world.harness.on_wait = lambda: world.workspace(WORKTREE).write(REPLY_FILE, reply)
    world.run(turn.id)
    world.commit(turn.id)
    return world.attempt(turn.id)


def test_a_stored_reply_carries_stars_in_place_of_a_project_value() -> None:
    world = with_values(API_TOKEN=VALUE)

    stored = replied(world, f"set {VALUE} in the header")

    assert stored.reply == f"set {REDACTION} in the header"


def test_a_json_escaped_project_value_in_a_reply_is_redacted_too() -> None:
    world = with_values(API_TOKEN=QUOTED)

    stored = replied(world, f'{{"token": "{json.dumps(QUOTED)[1:-1]}"}}')

    assert stored.reply == f'{{"token": "{REDACTION}"}}'


def test_a_value_at_the_cap_is_redacted_before_the_reply_is_capped() -> None:
    world = with_values(API_TOKEN=VALUE)
    padding = "x" * (REPLY_LIMIT - len(VALUE) // 2)

    stored = replied(world, f"{padding}{VALUE} and more after it")

    assert stored.reply is not None
    assert VALUE[: len(VALUE) // 2] not in stored.reply


def test_a_reply_of_a_project_with_no_values_is_stored_byte_for_byte() -> None:
    world = with_values()

    stored = replied(world, f"set {VALUE} in the header")

    assert stored.reply == f"set {VALUE} in the header"
