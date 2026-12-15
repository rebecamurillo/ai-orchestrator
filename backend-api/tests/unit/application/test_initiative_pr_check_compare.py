"""`application/jobs/initiative_pr_check.py` — issue 56: a branch landed without a pull request."""

from __future__ import annotations

from structlog.testing import capture_logs

from orchestrator.application.jobs.initiative_pr_check import (
    InitiativePrCheckPorts,
    run_initiative_pr_check,
)
from orchestrator.domain.entities.initiative import Initiative
from orchestrator.domain.entities.run import Run
from tests.unit.application.initiative_transition_world import TransitionWorld
from tests.unit.fakes.clock import FakeClock
from tests.unit.fakes.pull_requests import FakePullRequests

URL = "https://github.com/o/a/compare/main...feat/example"
OTHER = "https://github.com/o/b/compare/develop...feat/example"
KEY = ("o", "a", "feat/example")
OTHER_KEY = ("o", "b", "feat/example")
CONTAINED = ("o", "a", "main", "feat/example")
OTHER_CONTAINED = ("o", "b", "develop", "feat/example")
BUILD_POSITION = 2


def ports_for(world: TransitionWorld, pull_requests: FakePullRequests) -> InitiativePrCheckPorts:
    return InitiativePrCheckPorts(
        uow=world.uow,
        initiatives=world.initiatives,
        runs=world.runs,
        pull_requests=pull_requests,
        clock=FakeClock(),
    )


def build_run(world: TransitionWorld, *urls: str, status: str = "done") -> Run:
    return world.ended_run(BUILD_POSITION, status=status, compare_urls=urls)


def stored(world: TransitionWorld) -> Initiative:
    found = world.initiatives.get(world.initiative_row.id)
    assert found is not None
    return found


def test_no_merged_pull_request_but_the_head_in_the_base_marks_it_merged() -> None:
    world = TransitionWorld()
    build_run(world, URL)
    pull_requests = FakePullRequests(contained={CONTAINED: True})

    assert run_initiative_pr_check(ports_for(world, pull_requests)) == (world.initiative_row.id,)

    assert stored(world).pr_merged_at is not None
    assert pull_requests.calls == [KEY]
    assert pull_requests.contained_calls == [CONTAINED]


def test_a_merged_pull_request_is_not_followed_by_a_compare() -> None:
    world = TransitionWorld()
    build_run(world, URL)
    pull_requests = FakePullRequests({KEY: True})

    assert run_initiative_pr_check(ports_for(world, pull_requests)) == (world.initiative_row.id,)

    assert pull_requests.contained_calls == []


def test_a_head_ahead_of_the_base_leaves_the_initiative_open() -> None:
    world = TransitionWorld()
    build_run(world, URL)
    pull_requests = FakePullRequests()

    assert run_initiative_pr_check(ports_for(world, pull_requests)) == ()

    assert stored(world).pr_merged_at is None
    assert pull_requests.contained_calls == [CONTAINED]


def test_an_unreadable_compare_is_unknown_never_merged_and_is_logged() -> None:
    world = TransitionWorld()
    build_run(world, URL)
    pull_requests = FakePullRequests(contained_unreadable=[CONTAINED])

    with capture_logs() as logs:
        assert run_initiative_pr_check(ports_for(world, pull_requests)) == ()

    assert stored(world).pr_merged_at is None
    assert any(
        e["event"] == "initiative_pr_check" and e["reason"] == "GitHub unreadable" for e in logs
    )


def test_an_unreadable_pull_request_answer_is_not_followed_by_a_compare() -> None:
    world = TransitionWorld()
    build_run(world, URL)
    pull_requests = FakePullRequests(unreadable=[KEY], contained={CONTAINED: True})

    assert run_initiative_pr_check(ports_for(world, pull_requests)) == ()

    assert pull_requests.contained_calls == []


def test_every_link_must_be_merged_or_contained_each_against_its_own_base() -> None:
    world = TransitionWorld()
    build_run(world, URL, OTHER)
    pull_requests = FakePullRequests({OTHER_KEY: True}, contained={CONTAINED: True})
    assert run_initiative_pr_check(ports_for(world, pull_requests)) == (world.initiative_row.id,)
    assert pull_requests.contained_calls == [CONTAINED]

    other = TransitionWorld()
    build_run(other, URL, OTHER)
    partial = FakePullRequests(contained={OTHER_CONTAINED: True})
    assert run_initiative_pr_check(ports_for(other, partial)) == ()
    assert partial.contained_calls == [CONTAINED, OTHER_CONTAINED]


def test_a_build_run_not_done_is_never_compared() -> None:
    world = TransitionWorld()
    build_run(world, URL, status="running")
    pull_requests = FakePullRequests(contained={CONTAINED: True})

    assert run_initiative_pr_check(ports_for(world, pull_requests)) == ()

    assert pull_requests.contained_calls == []
