"""`application/jobs/initiative_pr_check.py` — issue 111 item 1: a build that pushed no commit.

Decision 2027-01-01 (issue 111): the pass does not mark an initiative merged when the build
Run's `.` record has `base_tip` and `head_pushed` both known and equal; when either is unknown,
or no record port is given, it behaves as before.
"""

from __future__ import annotations

from structlog.testing import capture_logs

from orchestrator.application.jobs.initiative_pr_check import (
    InitiativePrCheckPorts,
    run_initiative_pr_check,
)
from orchestrator.domain.entities.initiative import Initiative
from orchestrator.domain.entities.run import Run
from orchestrator.domain.entities.run_records import ROOT_PATH, RunRepositoryRecord
from orchestrator.domain.ids import new_id
from tests.unit.application.initiative_transition_world import TransitionWorld
from tests.unit.fakes.clock import FakeClock
from tests.unit.fakes.pull_requests import FakePullRequests
from tests.unit.fakes.run_records import FakeRunRepositoryRecords

URL = "https://github.com/o/a/compare/main...feat/example"
CONTAINED = ("o", "a", "main", "feat/example")
BUILD_POSITION = 2


def ports_for(
    world: TransitionWorld,
    pull_requests: FakePullRequests,
    records: FakeRunRepositoryRecords | None,
) -> InitiativePrCheckPorts:
    return InitiativePrCheckPorts(
        uow=world.uow,
        initiatives=world.initiatives,
        runs=world.runs,
        pull_requests=pull_requests,
        clock=FakeClock(),
        records=records,
    )


def done_build(world: TransitionWorld) -> Run:
    return world.ended_run(BUILD_POSITION, status="done", compare_urls=(URL,))


def records_with(
    run: Run, *, base_tip: str | None, head_pushed: str | None, path: str = ROOT_PATH
) -> FakeRunRepositoryRecords:
    records = FakeRunRepositoryRecords()
    records.rows.append(
        RunRepositoryRecord(
            id=new_id(),
            run_id=run.id,
            path=path,
            remote_url="https://github.com/o/a",
            base_branch="main",
            branch="feat/example",
            base_tip=base_tip,
            head_pushed=head_pushed,
        )
    )
    return records


def stored(world: TransitionWorld) -> Initiative:
    found = world.initiatives.get(world.initiative_row.id)
    assert found is not None
    return found


def test_a_build_that_pushed_the_base_tip_unchanged_is_not_marked_merged() -> None:
    world = TransitionWorld()
    run = done_build(world)
    records = records_with(run, base_tip="abc", head_pushed="abc")
    pull_requests = FakePullRequests(contained={CONTAINED: True})

    with capture_logs() as events:
        marked = run_initiative_pr_check(ports_for(world, pull_requests, records))

    assert marked == ()
    assert stored(world).pr_merged_at is None
    assert pull_requests.calls == [("o", "a", "feat/example")]
    assert pull_requests.contained_calls == []
    assert [event["reason"] for event in events] == ["build pushed no commit"]


def test_a_build_that_pushed_no_commit_is_marked_merged_when_a_pull_request_merged() -> None:
    world = TransitionWorld()
    run = done_build(world)
    records = records_with(run, base_tip="abc", head_pushed="abc")
    pull_requests = FakePullRequests(answers={("o", "a", "feat/example"): True})

    assert run_initiative_pr_check(ports_for(world, pull_requests, records)) == (
        world.initiative_row.id,
    )
    assert stored(world).pr_merged_at is not None
    assert pull_requests.contained_calls == []


def test_a_build_that_pushed_its_own_commit_is_marked_merged_once_contained() -> None:
    world = TransitionWorld()
    run = done_build(world)
    records = records_with(run, base_tip="abc", head_pushed="def")
    pull_requests = FakePullRequests(contained={CONTAINED: True})

    assert run_initiative_pr_check(ports_for(world, pull_requests, records)) == (
        world.initiative_row.id,
    )
    assert stored(world).pr_merged_at is not None


def test_an_unknown_base_tip_or_pushed_head_or_no_root_record_behaves_as_before() -> None:
    cases: list[tuple[str | None, str | None, str]] = [
        (None, "abc", ROOT_PATH),
        ("abc", None, ROOT_PATH),
        ("abc", "abc", "member"),
    ]
    for base_tip, head_pushed, path in cases:
        world = TransitionWorld()
        run = done_build(world)
        records = records_with(run, base_tip=base_tip, head_pushed=head_pushed, path=path)
        pull_requests = FakePullRequests(contained={CONTAINED: True})

        assert run_initiative_pr_check(ports_for(world, pull_requests, records)) == (
            world.initiative_row.id,
        )
        assert stored(world).pr_merged_at is not None


def test_no_records_port_behaves_as_before() -> None:
    world = TransitionWorld()
    done_build(world)
    pull_requests = FakePullRequests(contained={CONTAINED: True})

    assert run_initiative_pr_check(ports_for(world, pull_requests, None)) == (
        world.initiative_row.id,
    )
    assert stored(world).pr_merged_at is not None
