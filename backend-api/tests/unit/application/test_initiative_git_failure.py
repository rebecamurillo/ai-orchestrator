"""Initiative create and reopen answer a `RemoteFailure` when git fails, and write nothing
(issue 37); an advance blocks with the failure as its reason, as it always did."""

from __future__ import annotations

from typing import Any

import pytest

from orchestrator.application.git_failure import AUTH_HINT
from orchestrator.application.use_cases.initiative_advance import advance_initiative
from orchestrator.application.use_cases.initiative_reopen import reopen_initiative
from orchestrator.application.use_cases.initiatives import create_initiative
from orchestrator.domain.errors import RemoteFailure
from orchestrator.domain.ports.git import GitError
from tests.unit.application.initiative_transition_world import PROJECT_BUDGET, TransitionWorld
from tests.unit.application.initiative_world import InitiativeWorld
from tests.unit.fakes.git import DEFAULT_REF
from tests.unit.fakes.remote_branches import FakeRemoteGit

REFUSED = GitError(
    command="git ls-remote",
    exit_code=128,
    output="fatal: Authentication failed for 'https://***@github.com/org/hub.git/'",
)

#: `ls_remote` of the spec branch answers "absent", then of the default branch its tip.
HEALTHY = [None, DEFAULT_REF]

#: One script per git call an operation makes, in the order it makes them: the call named
#: refuses and every call before it answers as a healthy remote does.
CALLS: dict[str, dict[str, list[Any]]] = {
    "first_ls_remote": {"ls_remote": [REFUSED]},
    "second_ls_remote": {"ls_remote": [None, REFUSED]},
    "clone_base": {"ls_remote": HEALTHY, "clone_base": [REFUSED]},
    "fetch_base": {"ls_remote": HEALTHY, "base_exists": [True], "fetch_base": [REFUSED]},
    "create_branch": {"ls_remote": HEALTHY, "create_remote_branch": [REFUSED]},
}


@pytest.mark.parametrize("call", CALLS)
def test_a_create_whose_git_call_fails_is_a_remote_failure_and_stores_nothing(call: str) -> None:
    world = InitiativeWorld(git=FakeRemoteGit(**CALLS[call]))

    with world.uow, pytest.raises(RemoteFailure) as caught:
        create_initiative(world.ports, world.project.id, name="Snake v3", first_message="hi")

    assert caught.value.url == world.hub.url
    assert caught.value.hint == AUTH_HINT
    assert caught.value.output == REFUSED.output
    assert caught.value.__cause__ is REFUSED
    assert world.initiatives.initiatives == {}
    assert world.runs.runs == {}
    assert world.git.remote_branches == set()
    assert world.git.called("delete_remote_branch") == []


@pytest.mark.parametrize("call", CALLS)
def test_a_reopen_whose_git_call_fails_is_a_remote_failure_and_changes_nothing(call: str) -> None:
    world = TransitionWorld(scripts=CALLS[call])
    world.remote.refs = None
    live = world.ended_run(0, status="needs_you", park_kind="conversation")

    with world.uow, pytest.raises(RemoteFailure) as caught:
        reopen_initiative(world.ports, world.initiative_row.id, "tech", "agent exited 1")

    assert caught.value.url == world.hub.url
    assert caught.value.hint == AUTH_HINT
    assert caught.value.__cause__ is REFUSED
    assert list(world.runs.runs) == [live.id]
    assert world.runs.runs[live.id].status == "needs_you"
    assert world.engine.calls == []
    assert world.initiatives.initiatives[world.initiative_row.id].round == 1
    assert world.remote.remote_branches == set()


def test_an_advance_that_meets_a_git_failure_blocks_with_its_words() -> None:
    world = TransitionWorld(scripts={"ls_remote": [REFUSED]})
    world.defaults(default_budget_usd=PROJECT_BUDGET, default_harness="claude")
    world.remote.refs = None
    advance = world.advance_of(world.ended_run(1))

    advance_initiative(world.advance_ports(), advance.id)

    stored = next(a for a in world.advances.advances if a.id == advance.id)
    assert stored.consumed_at is None
    assert "Authentication failed" in (stored.blocked_reason or "")
