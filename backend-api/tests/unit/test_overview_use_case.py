"""The overview Garden reads an instance through (initiative orchestrator-garden-dashboard,
story 1.2, 2026-12-21; SPEC CAP-2, ARCHITECTURE.md G-3 and § 14 A-1..A-5)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import pytest

from orchestrator.api.schemas.overview import OverviewInitiativeOut
from orchestrator.application.metrics.live import MetricsReadPorts
from orchestrator.application.use_cases import initiative_totals, metrics_read
from orchestrator.application.use_cases.metrics_read import MetricsQueryPorts, RunMetrics
from orchestrator.application.use_cases.overview import (
    OVERVIEW_CONTRACT,
    EpicCount,
    Overview,
    OverviewPorts,
    read_overview,
)
from orchestrator.application.use_cases.overview_runs import Park, RunningStep
from orchestrator.domain.entities.facts import GatewayRead
from orchestrator.domain.entities.gate_record import GateRecord
from orchestrator.domain.entities.initiative import FrozenSequence, Initiative
from orchestrator.domain.entities.run import Run
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.entities.trajectory import GateResults, Trajectory
from orchestrator.domain.ids import new_id
from tests.unit.application.initiative_read_world import AT, NOW, ReadWorld, sequence
from tests.unit.fakes.facts import FakeFactSetRepository, FakeGatewayReadRepository
from tests.unit.fakes.metric_results import (
    FakeMetricCalculationRepository,
    FakeResultVersionRepository,
)
from tests.unit.fakes.projects import FakeProjectRepository
from tests.unit.fakes.run_records import FakeRunRepositoryRecords
from tests.unit.fakes.trajectories import FakeTrajectoryRepository
from tests.unit.fakes.workspace import FakeWorkspace

BUILD = 2
RUNNING_ROWS_PER_RUN = 2
FILE_READS_WITH_ONE_OPEN_RUN = 3
SPEC = 0
FOLDER = "initiatives/snake"
BUILD_TREE = "/work/wt/build"
OPEN_TREE = "/work/wt/open"
EPICS_YAML = f"{FOLDER}/epics.yaml"
EPICS = """\
- id: 1
  title: Something first
  spec_folder: e1
- id: 2
  title: Garden foundation
  spec_folder: e2
"""
E2_STORIES = """\
- id: "2.3"
  title: Hover card on a character
- id: "2.4"
"""


class World:
    """The shared fakes behind one `OverviewPorts`; worktrees are `root -> files`."""

    def __init__(self) -> None:
        self.read = ReadWorld()
        self.trajectories = FakeTrajectoryRepository()
        self.trees: dict[str, dict[str, str]] = {}
        self.gateway_reads = FakeGatewayReadRepository()
        self.fact_sets = FakeFactSetRepository()

    @property
    def project(self) -> Any:
        return self.read.project

    def workspace(self, path: str | None) -> FakeWorkspace:
        if path is None or path not in self.trees:
            return FakeWorkspace(None)
        return FakeWorkspace(path, self.trees[path])

    @property
    def metrics(self) -> MetricsQueryPorts:
        r = self.read
        return MetricsQueryPorts(
            read=MetricsReadPorts(
                runs=r.runs,
                steps=r.steps,
                attempts=r.attempts,
                records=r.records,
                fact_sets=self.fact_sets,
                gateway_reads=self.gateway_reads,
                run_records=FakeRunRepositoryRecords(),
                clock=r.clock,
            ),
            versions=FakeResultVersionRepository(),
            calculations=FakeMetricCalculationRepository(),
        )

    @property
    def ports(self) -> OverviewPorts:
        r = self.read
        return OverviewPorts(
            projects=r.projects,
            initiatives=r.initiatives,
            runs=r.runs,
            initiative_runs=r.runs,
            steps=r.steps,
            attempts=r.attempts,
            records=r.records,
            trajectories=self.trajectories,
            workspace=self.workspace,
            clock=r.clock,
            metrics=self.metrics,
        )

    def initiative(self, **over: Any) -> Initiative:
        return self.read.initiative(**over)

    def run(self, initiative: Initiative | None, **over: Any) -> Run:
        if initiative is None:
            # A Run of no initiative: only the project and repository ids are read off `owner`.
            owner: Any = SimpleNamespace(
                id=None, project_id=self.project.id, repository_id=self.read.hub.id
            )
            values: dict[str, Any] = {"initiative_round": None, "initiative_position": None}
            values.update(over)
            return self.read.run(owner, **values)
        return self.read.run(initiative, **over)

    def build(self, initiative: Initiative, **over: Any) -> Run:
        values: dict[str, Any] = {
            "position": BUILD,
            "status": "done",
            "inputs": {"initiative_folder": FOLDER},
            "worktree_path": BUILD_TREE,
        }
        values.update(over)
        return self.run(initiative, **values)

    def row(self, run: Run, seq: int, path: str, **over: Any) -> StepRun:
        values: dict[str, Any] = {
            "path": path,
            "label": f"{path} label",
            "kind": "agent",
            "status": "done",
            "with_resolved": {},
        }
        values.update(over)
        return self.read.row(run, seq, **values)

    def stories(self, run: Run, epic: int | None, ids: list[str], start: int = 1) -> None:
        """One `build` and one `verify` row per story, in order from `start`."""
        seq = start
        for index, story in enumerate(ids):
            frame = f"stories[{index}]" if epic is None else f"epics[{epic}].stories[{index}]"
            for step in ("build", "verify"):
                self.row(run, seq, f"{frame}.{step}", story_id=story)
                seq += 1

    def done(self, run: Run, frame: str, story_id: str | None, **over: Any) -> Trajectory:
        values: dict[str, Any] = {
            "id": new_id(),
            "run_id": run.id,
            "project_id": run.project_id,
            "repository_id": run.repository_id,
            "story_id": story_id,
            "epic_index": 0,
            "frame": frame,
            "gate_results": GateResults(build="liveness", verify="done", commit_guard="done"),
            "recorded_at": AT,
        }
        values.update(over)
        trajectory = Trajectory(**values)
        self.trajectories.add(trajectory)
        return trajectory

    def record(self, run: Run, event: Any, at: datetime) -> None:
        record = GateRecord(id=new_id(), run_id=run.id, at=at, event=event, actor="machine")
        self.read.records.add(record)


def counts(entries: tuple[EpicCount, ...]) -> list[tuple[str, int, int]]:
    return [(e.frame, e.stories_done, e.stories_total) for e in entries]


def only(result: Overview, initiative: Initiative) -> Any:
    return next(i for i in result.initiatives if i.id == initiative.id)


def listed(result: Overview, run: Run) -> Any:
    return next(r for r in result.runs if r.id == run.id)


# ── the instance ─────────────────────────────────────────────────────────────


def test_empty_instance() -> None:
    world = World()
    world.read.projects = FakeProjectRepository()

    result = read_overview(world.ports, "")

    assert result == Overview(
        overview_contract=1,
        instance_name=None,
        read_at=NOW,
        projects=(),
        initiatives=(),
        runs=(),
    )
    assert OVERVIEW_CONTRACT == 1
    assert read_overview(world.ports, "studio").instance_name == "studio"


def test_projects_by_name_then_id() -> None:
    world = World()
    other = world.read.project.model_copy(update={"id": new_id(), "name": "Acme", "slug": "b"})
    zed = world.read.project.model_copy(update={"id": new_id(), "name": "Zed", "slug": "z"})
    world.read.projects.add(zed)
    world.read.projects.add(other)

    result = read_overview(world.ports, "")

    first, second = sorted([world.read.project.id, other.id], key=str)
    assert [(p.name, p.id) for p in result.projects] == [
        ("Acme", first),
        ("Acme", second),
        ("Zed", zed.id),
    ]


# ── initiatives ──────────────────────────────────────────────────────────────


def test_cancelled_initiatives_are_left_out() -> None:
    world = World()
    world.initiative(slug="gone", cancelled_at=AT)
    kept = world.initiative(slug="kept", created_at=AT + timedelta(hours=1))

    result = read_overview(world.ports, "")

    assert [i.id for i in result.initiatives] == [kept.id]
    shown = result.initiatives[0]
    assert shown.created_at == AT + timedelta(hours=1)
    assert (shown.project_id, shown.name, shown.slug) == (kept.project_id, "Snake", "kept")
    assert not hasattr(shown, "status")
    assert "status" not in OverviewInitiativeOut.model_fields


def test_epic_story_counts() -> None:
    world = World()
    initiative = world.initiative()
    build = world.build(initiative)
    world.row(build, 0, "worktree", kind="git.worktree")
    world.stories(build, 0, ["1.1", "1.2", "1.3"], start=1)
    world.stories(build, 1, ["2.1", "2.2"], start=7)
    world.row(build, 11, "epics[1].push", kind="git.push")
    world.done(build, "epics[0].stories[0]", "1.1")
    world.done(build, "epics[0].stories[1]", "1.2")

    result = read_overview(world.ports, "")

    assert counts(only(result, initiative).epics) == [("epics[0]", 2, 3), ("epics[1]", 0, 2)]


def test_counts_survive_a_cancelled_rerun() -> None:
    world = World()
    initiative = world.initiative()
    earlier = world.build(initiative, initiative_round=1, status="failed", minutes=1)
    build = world.build(initiative, initiative_round=2, minutes=2)
    newer = world.build(initiative, initiative_round=3, minutes=3, status="cancelled")
    world.stories(build, 0, ["1.1", "1.2", "1.3"])
    world.stories(newer, 0, ["9.1"])
    other = world.initiative(slug="other")
    stranger = world.build(other)
    world.done(earlier, "epics[0].stories[0]", "1.1")
    world.done(stranger, "epics[0].stories[1]", "1.2")
    world.done(build, "epics[1].stories[2]", "1.3")
    world.done(build, "epics[0].stories[2]", None)

    result = read_overview(world.ports, "")

    assert counts(only(result, initiative).epics) == [("epics[0]", 1, 3)]


def test_the_build_run() -> None:
    world = World()
    initiative = world.initiative()
    spec = world.run(initiative, position=SPEC, status="done")
    world.stories(spec, 0, ["1.1"])
    no_build = FrozenSequence(
        package="p",
        sha="s",
        workflows=(sequence().workflows[2],),
        gate=sequence().gate,
        status_map={},
    )
    plain = world.initiative(slug="plain", sequence=no_build)
    stray = world.build(plain)
    world.stories(stray, 0, ["1.1"])

    result = read_overview(world.ports, "")

    assert only(result, initiative).epics == ()
    assert only(result, plain).epics == ()

    build = world.build(initiative, initiative_round=2)
    world.stories(build, 0, ["1.1", "1.2"])
    assert counts(only(read_overview(world.ports, ""), initiative).epics) == [("epics[0]", 0, 2)]


def test_root_entry_without_epic_loop() -> None:
    world = World()
    initiative = world.initiative()
    build = world.build(initiative)
    world.row(build, 0, "worktree", kind="git.worktree")
    world.stories(build, None, ["1", "2"])
    world.done(build, "stories[0]", "1")
    world.done(build, "epics[0].stories[1]", "2")

    entries = only(read_overview(world.ports, ""), initiative).epics

    assert entries == (EpicCount(frame="root", title=None, stories_done=1, stories_total=2),)


# ── titles ───────────────────────────────────────────────────────────────────


def _titled_world(*, removed: bool = False) -> tuple[World, Initiative, Run]:
    world = World()
    initiative = world.initiative()
    world.trees[BUILD_TREE] = {EPICS_YAML: EPICS, f"{FOLDER}/e2/stories.yaml": E2_STORIES}
    build = world.build(initiative, status="running", worktrees_removed=removed)
    world.stories(build, 0, ["1.1"])
    world.row(build, 5, "epics[1].stories[0].build", story_id="2.3", status="running")
    return world, initiative, build


def test_titles_from_the_spec_files() -> None:
    world, initiative, build = _titled_world()

    result = read_overview(world.ports, "")

    epics = only(result, initiative).epics
    assert [(e.frame, e.title) for e in epics] == [
        ("epics[0]", "Something first"),
        ("epics[1]", "Garden foundation"),
    ]
    (step,) = listed(result, build).steps
    assert step.story_title == "Hover card on a character"
    assert "build" not in (step.story_title or "")

    gone, gone_initiative, gone_build = _titled_world(removed=True)
    result = read_overview(gone.ports, "")
    assert [e.title for e in only(result, gone_initiative).epics] == [None, None]
    assert listed(result, gone_build).steps[0].story_title is None


def test_missing_titles_are_null() -> None:
    world = World()
    initiative = world.initiative()
    world.trees[BUILD_TREE] = {
        EPICS_YAML: "- id: 1\n  spec_folder: e1\n- id: 2\n  title: ''\n- id: 3\n  title: T\n",
        f"{FOLDER}/e1/stories.yaml": "- id: '1.1'\n",
    }
    build = world.build(initiative, status="running")
    world.row(build, 1, "epics[0].stories[0].build", story_id="1.1", status="running")
    world.row(build, 2, "epics[1].stories[0].build", story_id="2.1", status="running")
    world.row(build, 3, "epics[0].stories[1].build", story_id="1.9", status="running")
    world.row(build, 4, "epics[7].stories[0].build", story_id="8.1", status="running")
    world.row(build, 5, "epics[2].stories[0].build", story_id="3.1", status="running")

    result = read_overview(world.ports, "")

    assert [e.title for e in only(result, initiative).epics] == [None, None, None, "T"]
    assert [s.story_title for s in listed(result, build).steps] == [None] * 5

    for over in (
        {"worktree_path": "/work/wt/nowhere"},
        {"worktree_path": None},
        {"inputs": {}},
        {"inputs": {"initiative_folder": "elsewhere"}},
    ):
        bare = World()
        other = bare.initiative()
        bare.trees[BUILD_TREE] = {EPICS_YAML: EPICS}
        run = bare.build(other, **over)
        bare.stories(run, 1, ["2.1"])
        assert [e.title for e in only(read_overview(bare.ports, ""), other).epics] == [None], over


def test_story_title_without_epic_loop() -> None:
    world = World()
    world.trees[OPEN_TREE] = {
        "specs/fix/stories.yaml": "- id: 4\n  title: Fix the e2e port leak\n- id: 5\n"
    }
    run = world.run(
        None, status="running", inputs={"spec_folder": "specs/fix"}, worktree_path=OPEN_TREE
    )
    world.row(run, 1, "stories[0].build", story_id="4", status="running")
    bare = world.run(None, status="running", inputs={}, worktree_path=OPEN_TREE, minutes=1)
    world.row(bare, 1, "stories[0].build", story_id="4", status="running")
    world.row(bare, 2, "epics[0].stories[0].build", story_id="1.1", status="running")

    result = read_overview(world.ports, "")

    assert [s.story_title for s in listed(result, run).steps] == ["Fix the e2e port leak"]
    assert [s.story_title for s in listed(result, bare).steps] == [None, None]


def test_a_non_scalar_story_id_names_no_story() -> None:
    world = World()
    world.trees[OPEN_TREE] = {
        "specs/fix/stories.yaml": (
            "- id: &a [x, x]\n  title: Not a story\n- id: 4\n  title: Fix the e2e port leak\n"
        )
    }
    run = world.run(
        None, status="running", inputs={"spec_folder": "specs/fix"}, worktree_path=OPEN_TREE
    )
    world.row(run, 1, "stories[0].build", story_id="['x', 'x']", status="running")
    world.row(run, 2, "stories[1].build", story_id="4", status="running")

    result = read_overview(world.ports, "")

    assert [s.story_title for s in listed(result, run).steps] == [None, "Fix the e2e port leak"]


# ── open Runs ────────────────────────────────────────────────────────────────


def test_running_steps_only() -> None:
    world = World()
    started = AT + timedelta(minutes=5)
    run = world.run(None, status="running", inputs={"spec_folder": "s"})
    world.row(run, 1, "stories[0].plan", story_id="2.3", status="done")
    row = world.row(
        run, 2, "stories[0].build", story_id="2.3", status="running", label="Build story 2.3"
    )
    world.read.turn(row, 1, role="agent", ended_at=AT, model="old")
    world.read.turn(row, 2, role="agent", status="running", model="opus", started_at=started)
    world.read.turn(row, 3, role="agent", ended_at=AT, model="later")
    setup = world.row(run, 3, "worktree", kind="git.worktree", status="running", label="Worktree")
    parked = world.run(None, status="needs_you", minutes=1, park_kind="blocked")
    world.row(parked, 1, "stories[0].build", story_id="1", status="running")

    result = read_overview(world.ports, "")

    assert listed(result, run).steps == (
        RunningStep(
            path="stories[0].build",
            label="Build story 2.3",
            kind="agent",
            story_id="2.3",
            story_title=None,
            model="opus",
            started_at=started,
        ),
        RunningStep(
            path=setup.path,
            label="Worktree",
            kind="git.worktree",
            story_id=None,
            story_title=None,
            model=None,
            started_at=None,
        ),
    )
    assert listed(result, parked).steps == ()


def test_park() -> None:
    world = World()
    at = datetime(2026, 12, 21, 13, 38, tzinfo=UTC)
    run = world.run(
        None,
        status="needs_you",
        park_kind="verify_failed",
        park_path="stories[0].review",
        park_reason="Review found a contract mismatch",
    )
    world.row(run, 1, "stories[0].review", label="Review story 1", status="blocked")
    world.record(run, "verify_failed", at - timedelta(hours=1))
    world.record(run, "verify_failed", at)
    world.record(run, "blocked", at + timedelta(minutes=5))
    blank = world.run(
        None, status="needs_you", park_kind="budget", park_path="gone", park_reason="", minutes=1
    )
    running = world.run(None, status="running", minutes=2)

    result = read_overview(world.ports, "")

    assert listed(result, run).park == Park(
        step_path="stories[0].review",
        step_label="Review story 1",
        since=at,
        reason="Review found a contract mismatch",
    )
    assert listed(result, blank).park == Park(
        step_path="gone", step_label=None, since=None, reason=None
    )
    assert listed(result, running).park is None


def _metered_run(world: World, usd: str) -> Run:
    run = world.run(None, status="running", started_at=AT)
    row = world.row(run, 1, "stories[0].build", status="done")
    attempt = world.read.turn(row, 1, role="agent", harness="claude", ended_at=AT)
    world.gateway_reads.add(
        GatewayRead(
            id=new_id(),
            attempt_id=attempt.id,
            run_id=run.id,
            read_at=AT,
            trigger="attempt_end",
            provisional=False,
            usd=Decimal(usd),
        ),
        (),
    )
    return run


def test_cost_is_the_run_page_headline(monkeypatch: pytest.MonkeyPatch) -> None:
    world = World()
    run = _metered_run(world, "6.405")

    result = read_overview(world.ports, "")

    headline = initiative_totals.run_cost(metrics_read.run_metrics(world.metrics, run.id, None))
    assert headline.cost_usd is not None
    expected = headline.cost_usd.quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)
    assert listed(result, run).cost_usd == str(expected) == "6.41"

    def empty(ports: MetricsQueryPorts, run_id: UUID, v: int | None) -> RunMetrics:
        return RunMetrics(run_id, None, None, True, [])

    monkeypatch.setattr(metrics_read, "run_metrics", empty)
    assert listed(read_overview(world.ports, ""), run).cost_usd is None


def test_run_label() -> None:
    world = World()
    bare = world.run(None, status="running", inputs={"base_branch": "main"})
    named = world.run(None, status="running", label="fix: e2e port leak", minutes=1)
    nothing = world.run(None, status="needs_you", minutes=2)

    result = read_overview(world.ports, "")

    assert listed(result, bare).label == "main"
    assert listed(result, named).label == "fix: e2e port leak"
    assert listed(result, nothing).label == ""


def test_only_open_runs() -> None:
    world = World()
    initiative = world.initiative()
    for minutes, status in enumerate(("done", "failed", "queued", "cancelled")):
        world.run(None, status=status, minutes=minutes)
    running = world.run(initiative, status="running", minutes=5)
    parked = world.run(None, status="needs_you", minutes=6)

    result = read_overview(world.ports, "")

    assert [r.id for r in result.runs] == sorted([running.id, parked.id])
    shown = listed(result, running)
    assert (shown.project_id, shown.initiative_id, shown.status) == (
        running.project_id,
        initiative.id,
        "running",
    )
    assert listed(result, parked).initiative_id is None


def test_a_run_parked_between_the_two_list_reads_is_listed_once() -> None:
    world = World()
    run = world.run(None, status="running", park_kind="blocked")
    runs = world.read.runs

    class BothReads:
        """The `running` read, then the `needs_you` read after the Run parked."""

        def __getattr__(self, attribute: str) -> Any:
            return getattr(runs, attribute)

        def list_by_status(self, status: str) -> list[Run]:
            return [run]

    ports = world.ports
    result = read_overview(
        OverviewPorts(**{**vars(ports), "runs": BothReads()}),
        "",
    )

    assert [(r.id, r.status) for r in result.runs] == [(run.id, "needs_you")]


# ── the read budget (ARCHITECTURE.md G-3) ───────────────────────────────────


class Counting:
    """Counts the calls made through it to the shared fake it wraps; delegates the rest."""

    def __init__(self, inner: Any, log: list[str], name: str) -> None:
        self._inner = inner
        self._log = log
        self._name = name

    def __getattr__(self, attribute: str) -> Any:
        value = getattr(self._inner, attribute)
        if not callable(value):
            return value

        def call(*args: Any, **kwargs: Any) -> Any:
            self._log.append(f"{self._name}.{attribute}")
            return value(*args, **kwargs)

        return call


def _budget_world(open_runs: int) -> World:
    world = World()
    initiative = world.initiative()
    world.trees[BUILD_TREE] = {EPICS_YAML: EPICS, f"{FOLDER}/e2/stories.yaml": E2_STORIES}
    build = world.build(initiative)
    world.stories(build, 0, ["1.1", "1.2"])
    world.stories(build, 1, ["2.1", "2.2"], start=5)
    for index in range(4):
        world.done(build, f"epics[0].stories[{index}]", f"1.{index}")
    for n in range(open_runs):
        run = world.run(
            None,
            status="running",
            inputs={"initiative_folder": FOLDER},
            worktree_path=BUILD_TREE,
            minutes=10 + n,
        )
        world.stories(run, 1, ["2.3", "2.4", "2.5"])
        for row in world.read.steps.list_for_run(run.id)[:2]:
            world.read.steps.update(row.model_copy(update={"status": "running"}))
            world.read.turn(row, 1, role="agent", status="running")
    return world


def _counted(world: World, monkeypatch: pytest.MonkeyPatch) -> tuple[list[str], list[UUID]]:
    log: list[str] = []
    metrics_calls: list[UUID] = []

    def spy(ports: MetricsQueryPorts, run_id: UUID, v: int | None) -> RunMetrics:
        metrics_calls.append(run_id)
        return RunMetrics(run_id, None, None, True, [])

    monkeypatch.setattr(metrics_read, "run_metrics", spy)

    def workspace(path: str | None) -> Any:
        log.append("workspace")
        return Counting(world.workspace(path), log, "file")

    base = world.ports
    ports = OverviewPorts(
        projects=Counting(base.projects, log, "projects"),
        initiatives=Counting(base.initiatives, log, "initiatives"),
        runs=Counting(base.runs, log, "runs"),
        initiative_runs=Counting(base.initiative_runs, log, "initiative_runs"),
        steps=Counting(base.steps, log, "steps"),
        attempts=Counting(base.attempts, log, "attempts"),
        records=Counting(base.records, log, "records"),
        trajectories=Counting(base.trajectories, log, "trajectories"),
        workspace=workspace,
        clock=base.clock,
        metrics=base.metrics,
    )
    result = read_overview(ports, "")
    assert [r.id for r in result.runs] == metrics_calls
    return log, metrics_calls


def test_read_budget(monkeypatch: pytest.MonkeyPatch) -> None:
    sizes = (1, 2, 5)
    logs = {n: _counted(_budget_world(n), monkeypatch)[0] for n in sizes}

    one, two, five = (len(logs[n]) for n in sizes)
    per_run = two - one
    assert five == one + 4 * per_run
    names = ("attempts.list_for_row", "steps.list_for_run", "workspace", "file.read_lenient")
    for name in names:
        assert logs[5].count(name) - logs[1].count(name) == 4 * (
            logs[2].count(name) - logs[1].count(name)
        ), name
    # Two running rows per open Run: no attempt read for a done row.
    assert logs[1].count("attempts.list_for_row") == RUNNING_ROWS_PER_RUN
    # The build Run's epics.yaml; per open Run its epics.yaml and one stories.yaml.
    assert logs[1].count("file.read_lenient") == FILE_READS_WITH_ONE_OPEN_RUN
    assert logs[1].count("trajectories.list_for_project") == 1
    assert logs[1].count("records.list_for_run") == 0
    assert logs[5].count("trajectories.list_for_project") == 1


def test_needs_you_reads_its_gate_records(monkeypatch: pytest.MonkeyPatch) -> None:
    world = World()
    world.run(None, status="needs_you", park_kind="blocked")

    log, calls = _counted(world, monkeypatch)

    assert log.count("records.list_for_run") == 1
    assert log.count("attempts.list_for_row") == 0
    assert len(calls) == 1
