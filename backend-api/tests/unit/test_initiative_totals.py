"""Run cost and duration, and the initiative totals, on the initiative read (orchestrator-ui-rebuild
3-1, 2026-12-14; ARCH-1, UI-6)."""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest

from orchestrator.api.schemas.initiatives import InitiativeTotalsOut
from orchestrator.application.metrics.live import MetricsReadPorts
from orchestrator.application.metrics.values import MetricValue
from orchestrator.application.use_cases import initiative_totals, metrics_read
from orchestrator.application.use_cases.initiative_totals import (
    UNRECORDED,
    RunCost,
    build_progress,
    read_costs,
    run_cost,
    totals,
)
from orchestrator.application.use_cases.initiative_view_types import (
    DetailRun,
    DetailStep,
    DetailWorkflow,
    InitiativeDetail,
)
from orchestrator.application.use_cases.initiative_views import initiative_detail
from orchestrator.application.use_cases.metrics_read import MetricsQueryPorts, RunMetrics
from orchestrator.domain.entities.facts import GatewayRead
from orchestrator.domain.entities.initiative import FrozenSequence, FrozenWorkflow, Initiative
from orchestrator.domain.entities.initiative_advance import InitiativeAdvance
from orchestrator.domain.entities.metric_results import ResultVersion
from orchestrator.domain.entities.run import Run
from orchestrator.domain.ids import new_id
from tests.unit.application.initiative_read_world import AT, ReadWorld, sequence
from tests.unit.application.test_metric_versions import stored
from tests.unit.fakes.facts import FakeFactSetRepository, FakeGatewayReadRepository
from tests.unit.fakes.metric_results import (
    FakeMetricCalculationRepository,
    FakeResultVersionRepository,
)
from tests.unit.fakes.run_records import FakeRunRepositoryRecords

ONE = 1
TWO = 2
THREE = 3
FIVE = 5


class Metered:
    """`MetricsQueryPorts` over the same fakes a `ReadWorld` reads through."""

    def __init__(self, world: ReadWorld) -> None:
        self.world = world
        self.gateway_reads = FakeGatewayReadRepository()
        self.fact_sets = FakeFactSetRepository()
        self.run_records = FakeRunRepositoryRecords()
        self.versions = FakeResultVersionRepository()
        self.calculations = FakeMetricCalculationRepository()

    @property
    def ports(self) -> MetricsQueryPorts:
        world = self.world
        return MetricsQueryPorts(
            read=MetricsReadPorts(
                runs=world.runs,
                steps=world.steps,
                attempts=world.attempts,
                records=world.records,
                fact_sets=self.fact_sets,
                gateway_reads=self.gateway_reads,
                run_records=self.run_records,
                clock=world.clock,
            ),
            versions=self.versions,
            calculations=self.calculations,
        )

    def version(self, run: Run, *values: Any) -> None:
        store(self.versions, run, *values)

    def cost(self, run: Run, usd: str | None, **over: Any) -> None:
        store_cost(self.versions, run, usd, **over)

    def read(self, attempt_id: UUID, run: Run, usd: str, *, provisional: bool) -> None:
        self.gateway_reads.add(
            GatewayRead(
                id=new_id(),
                attempt_id=attempt_id,
                run_id=run.id,
                read_at=AT,
                trigger="attempt_end",
                provisional=provisional,
                usd=Decimal(usd),
            ),
            (),
        )


def store(versions: FakeResultVersionRepository, run: Run, *values: Any) -> None:
    version = ResultVersion(
        id=new_id(),
        run_id=run.id,
        n=versions.next_n(run.id),
        calculated_at=AT,
        entry_point=("manual",),
        methods=("cost.gateway@1",),
    )
    versions.add(version, list(values))


def store_cost(
    versions: FakeResultVersionRepository, run: Run, usd: str | None, **over: Any
) -> None:
    """A stored version holding `run`'s run-scope `cost.gateway`: a figure or a word."""
    fields: dict[str, Any] = {
        "scope_type": "run",
        "scope_key": "run",
        "unit": "USD",
        "value_num": None if usd is None else Decimal(usd),
    }
    if usd is None:
        fields["missing"] = "not recorded"
    fields.update(over)
    store(versions, run, stored("cost.gateway", **fields))


def ended(world: ReadWorld, initiative: Initiative, **over: Any) -> Run:
    values: dict[str, Any] = {
        "status": "done",
        "started_at": AT,
        "ended_at": AT + timedelta(seconds=90),
    }
    values.update(over)
    return world.run(initiative, **values)


def read(world: ReadWorld, metered: Metered, initiative: Initiative) -> InitiativeDetail:
    return initiative_detail(world.ports, initiative.id, metrics=metered.ports)


def gateway_item(metrics: RunMetrics) -> Any:
    return next(
        (i for i in metrics.items if i.metric_id == "cost.gateway" and i.scope_type == "run"),
        None,
    )


def by_id(detail: InitiativeDetail) -> dict[UUID, DetailRun]:
    return {run.id: run for run in detail.runs}


def test_ac1_a_run_with_no_figure_is_null_and_counts_unrecorded() -> None:
    world = ReadWorld()
    metered = Metered(world)
    initiative = world.initiative()
    run = ended(world, initiative)
    metered.cost(run, None)

    detail = read(world, metered, initiative)

    assert by_id(detail)[run.id].cost_usd is None
    assert detail.totals.cost_unrecorded_runs == ONE
    assert detail.totals.cost_usd is None


def test_ac2_the_total_is_a_decimal_sum_and_serialises_as_money() -> None:
    world = ReadWorld()
    metered = Metered(world)
    initiative = world.initiative()
    for minutes, usd in enumerate(["1.10", "2.205", None]):
        metered.cost(ended(world, initiative, minutes=minutes, initiative_round=minutes + 1), usd)

    detail = read(world, metered, initiative)

    assert detail.totals.cost_usd == Decimal("3.305")
    assert detail.totals.cost_unrecorded_runs == ONE
    dumped = InitiativeTotalsOut.of(detail.totals).model_dump(mode="json")
    assert dumped["cost_usd"] == "3.305000"


def test_ac3_two_rounds_at_one_shown_workflow_sum_together() -> None:
    world = ReadWorld()
    metered = Metered(world)
    initiative = world.initiative()
    spec = ended(world, initiative, minutes=0)
    first = ended(world, initiative, position=2, minutes=1, initiative_round=1)
    second = ended(world, initiative, position=2, minutes=2, initiative_round=2)
    metered.cost(spec, "0.50")
    metered.cost(first, "1.25")
    metered.cost(second, "2")

    detail = read(world, metered, initiative)

    shares = {share.position: share for share in detail.totals.by_workflow}
    assert shares[TWO].cost_usd == Decimal("3.25")
    assert shares[ONE].cost_usd == Decimal("0.50")
    assert sum(s.cost_usd or Decimal(0) for s in shares.values()) == detail.totals.cost_usd


def test_ac4_a_build_run_with_story_frames_counts_stories() -> None:
    world = ReadWorld()
    metered = Metered(world)
    initiative = world.initiative()
    build = world.run(initiative, position=2, status="running")
    for n in range(1, FIVE + 1):
        world.row(
            build,
            n,
            path=f"stories[{n}].steps[1]",
            kind="git.commit",
            status="done" if n <= THREE else "planned",
            with_resolved={},
        )

    detail = read(world, metered, initiative)

    assert (detail.totals.items_done, detail.totals.items_total) == (THREE, FIVE)
    assert detail.totals.items_unit == "stories"


def test_ac4_without_a_build_run_items_are_the_initiative_steps() -> None:
    world = ReadWorld()
    metered = Metered(world)
    initiative = world.initiative()
    run = world.run(initiative, status="running")
    world.row(run, 1, status="done")

    detail = read(world, metered, initiative)

    steps = [s for w in detail.workflows for s in w.steps]
    assert detail.totals.items_unit == "steps"
    assert detail.totals.items_total == len(steps)
    assert detail.totals.items_done == sum(1 for s in steps if s.status == "done")
    assert detail.totals.items_done == ONE


def _your_turn(world: ReadWorld, initiative: Initiative) -> None:
    world.parked_spec(initiative, turns=3)


def _not_closed(world: ReadWorld, initiative: Initiative) -> None:
    world.parked_spec(initiative, park_reason="step not closed · SPEC.md missing")


def _older_parked(world: ReadWorld, initiative: Initiative) -> None:
    world.run(initiative, status="needs_you", park_kind="blocked", park_path="x", minutes=0)
    world.run(initiative, position=2, status="running", minutes=5)


def _parked_latest(world: ReadWorld, initiative: Initiative) -> None:
    world.run(initiative, status="running", minutes=0)
    world.run(
        initiative, position=2, status="needs_you", park_kind="blocked", park_path="x", minutes=5
    )


def _blocked_advance(world: ReadWorld, initiative: Initiative) -> None:
    world.advances.add(
        InitiativeAdvance(
            id=new_id(),
            initiative_id=initiative.id,
            round=1,
            position=1,
            from_run_id=new_id(),
            blocked_reason="no slot",
        )
    )


@pytest.mark.parametrize(
    ("seed", "expected"),
    [
        (_your_turn, 0),
        (_not_closed, 1),
        (_older_parked, 0),
        (_parked_latest, 1),
        (_blocked_advance, 1),
    ],
)
def test_needs_you_agrees_with_status_for_every_reason(seed: Any, expected: int) -> None:
    world = ReadWorld()
    metered = Metered(world)
    initiative = world.initiative()
    seed(world, initiative)

    detail = read(world, metered, initiative)

    assert detail.totals.needs_you == (1 if detail.row.status == "waiting for her" else 0)
    assert detail.totals.needs_you == expected


def gated_sequence() -> FrozenSequence:
    """spec (workflow 1), gate (shown as a step), build (workflow 2), deploy (workflow 3)."""
    base = sequence(deploy=True)
    gate = FrozenWorkflow(
        workflow="gate",
        template="p/gate",
        version=1,
        type="interactive",
        shown_as="step",
        steps=(),
    )
    workflows = list(base.workflows)
    workflows.insert(3, gate)
    return FrozenSequence(
        package=base.package,
        sha=base.sha,
        workflows=tuple(workflows),
        gate=base.gate,
        status_map=base.status_map,
    )


def test_by_workflow_uses_shown_numbering() -> None:
    world = ReadWorld()
    metered = Metered(world)
    initiative = world.initiative()
    merge = ended(world, initiative, position=1, minutes=1)
    build = ended(world, initiative, position=2, minutes=2)
    metered.cost(merge, "0.25")
    metered.cost(build, "1")

    detail = read(world, metered, initiative)

    assert [s.position for s in detail.totals.by_workflow] == [w.position for w in detail.workflows]
    runs = by_id(detail)
    assert runs[build.id].position == TWO
    assert runs[build.id].workflow == TWO
    assert runs[merge.id].workflow == ONE
    shares = {s.position: s.cost_usd for s in detail.totals.by_workflow}
    assert shares == {ONE: Decimal("0.25"), TWO: Decimal(1)}


def test_step_shown_entry_counts_under_preceding_workflow() -> None:
    world = ReadWorld()
    metered = Metered(world)
    initiative = world.initiative(sequence=gated_sequence())
    build = ended(world, initiative, position=2, minutes=1)
    gate = ended(world, initiative, position=3, minutes=2)
    deploy = ended(world, initiative, position=4, minutes=3)
    metered.cost(build, "1")
    metered.cost(gate, "0.5", missing="partial", partial_n=1, partial_m=2)
    metered.cost(deploy, "2")

    detail = read(world, metered, initiative)

    runs = by_id(detail)
    assert runs[gate.id].workflow == TWO
    shares = {s.position: s for s in detail.totals.by_workflow}
    assert shares[TWO].cost_usd == Decimal("1.5")
    assert shares[TWO].partial_runs == ONE
    assert shares[THREE].cost_usd == Decimal(2)
    assert shares[ONE].cost_usd is None
    assert sum(s.cost_usd or Decimal(0) for s in shares.values()) == detail.totals.cost_usd
    assert detail.totals.cost_partial_runs == ONE


def test_run_figures_equal_metrics_read() -> None:
    world = ReadWorld()
    metered = Metered(world)
    initiative = world.initiative()
    run = ended(world, initiative)
    metered.version(
        run,
        stored(
            "cost.gateway",
            scope_type="run",
            scope_key="run",
            unit="USD",
            value_num=Decimal("0.75"),
        ),
        stored("time.wall", scope_type="run", scope_key="run", unit="s", value_num=Decimal(90)),
    )

    detail = read(world, metered, initiative)

    metrics = metrics_read.run_metrics(metered.ports, run.id, None)
    gateway = gateway_item(metrics)
    wall = next(i for i in metrics.items if i.metric_id == "time.wall" and i.scope_type == "run")
    shown = by_id(detail)[run.id]
    assert shown.cost_usd == gateway.value_num
    assert shown.wall_clock_seconds == int(wall.value_num)


def test_cost_usd_agrees_with_cost_gateway_on_provisional_and_partial() -> None:
    world = ReadWorld()
    metered = Metered(world)
    initiative = world.initiative()
    run = world.run(initiative, position=2, status="running", started_at=AT)
    settled_row = world.row(run, 1, kind="agent", status="done", with_resolved={})
    open_row = world.row(run, 2, kind="agent", status="running", with_resolved={})
    settled = world.turn(settled_row, 1, role="agent", harness="claude", ended_at=AT)
    provisional = world.turn(open_row, 1, role="agent", harness="claude", status="running")
    metered.read(settled.id, run, "1.20", provisional=False)
    metered.read(provisional.id, run, "0.40", provisional=True)

    detail = read(world, metered, initiative)

    gateway = gateway_item(metrics_read.run_metrics(metered.ports, run.id, None))
    shown = by_id(detail)[run.id]
    assert gateway.missing == "partial"
    assert shown.cost_usd == gateway.value_num
    assert (shown.cost_partial_n, shown.cost_partial_m) == (gateway.partial_n, gateway.partial_m)
    assert shown.cost_partial_n is not None
    assert detail.totals.cost_partial_runs == ONE
    assert detail.totals.cost_usd == gateway.value_num


def test_ended_run_without_version_is_unrecorded() -> None:
    world = ReadWorld()
    metered = Metered(world)
    initiative = world.initiative()
    run = ended(world, initiative)

    detail = read(world, metered, initiative)

    assert metrics_read.run_metrics(metered.ports, run.id, None).items == []
    assert by_id(detail)[run.id].cost_usd is None
    assert detail.totals.cost_unrecorded_runs == ONE


def test_shell_only_run_counts_unrecorded() -> None:
    world = ReadWorld()
    metered = Metered(world)
    initiative = world.initiative()
    shell = ended(world, initiative, minutes=0)
    metered.cost(shell, None, missing="n/a — shell step, no model called")
    queued = world.run(initiative, position=2, status="queued", minutes=1)

    detail = read(world, metered, initiative)

    runs = by_id(detail)
    assert runs[shell.id].cost_usd is None
    assert runs[queued.id].cost_usd is None
    assert detail.totals.cost_unrecorded_runs == TWO


def test_a_read_without_metric_ports_leaves_every_run_unrecorded() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    run = world.run(initiative)

    assert read_costs(None, [run]) == {run.id: UNRECORDED}
    detail = initiative_detail(world.ports, initiative.id)
    assert detail.totals.cost_unrecorded_runs == ONE


def value(**over: Any) -> MetricValue:
    fields: dict[str, Any] = {
        "metric_id": "cost.gateway",
        "method_id": "cost.gateway@1",
        "scope_type": "run",
        "scope_key": "run",
    }
    fields.update(over)
    return MetricValue(**fields)


def metrics_of(*items: MetricValue) -> RunMetrics:
    return RunMetrics(new_id(), None, None, True, list(items))


def test_run_cost_takes_the_first_run_scope_gateway_value() -> None:
    other = value(metric_id="cost.harness", value_num=Decimal(9))
    step = value(scope_type="step", scope_key="steps[1]", value_num=Decimal(8))
    first = value(value_num=Decimal("1.5"))
    second = value(value_num=Decimal(7))

    assert run_cost(metrics_of(other, step, first, second)) == RunCost(Decimal("1.5"), None, None)
    assert run_cost(metrics_of(other, step)) == UNRECORDED
    assert run_cost(metrics_of(value(missing="not recorded"))) == UNRECORDED
    partial = value(value_num=Decimal(2), missing="partial", partial_n=1, partial_m=3)
    assert run_cost(metrics_of(partial)) == RunCost(Decimal(2), 1, 3)


def test_read_costs_calls_the_member_read_once_per_run(monkeypatch: pytest.MonkeyPatch) -> None:
    world = ReadWorld()
    metered = Metered(world)
    initiative = world.initiative()
    runs = [ended(world, initiative, minutes=n, initiative_round=n + 1) for n in range(TWO)]
    calls: list[UUID] = []
    real = metrics_read.run_metrics

    def spy(ports: MetricsQueryPorts, run_id: UUID, v: int | None) -> RunMetrics:
        calls.append(run_id)
        assert v is None
        return real(ports, run_id, v)

    monkeypatch.setattr(initiative_totals.metrics_read, "run_metrics", spy)

    costs = read_costs(metered.ports, runs)

    assert calls == [run.id for run in runs]
    assert costs == {run.id: UNRECORDED for run in runs}


def test_build_progress_is_none_without_a_build_index_or_a_build_run() -> None:
    world = ReadWorld()
    spec_only = FrozenSequence(
        package="p",
        sha="s",
        workflows=(sequence().workflows[2],),
        gate=sequence().gate,
        status_map={},
    )
    lone = world.initiative(sequence=spec_only)
    plain = world.initiative(slug="plain")
    spec_run = world.run(plain)

    assert build_progress(lone, [], {}) is None
    assert build_progress(plain, [spec_run], {spec_run.id: []}) is None


def test_build_progress_reads_the_latest_build_run() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    older = world.run(initiative, position=2, minutes=1)
    newer = world.run(initiative, position=2, minutes=2, initiative_round=2)
    rows = {
        older.id: [],
        newer.id: [
            world.row(newer, 1, path="stories[1].steps[1]", kind="git.commit", status="done")
        ],
    }

    found = build_progress(initiative, [older, newer], rows)

    assert found is not None
    assert (found.stories_done, found.stories_total) == (ONE, ONE)


def step(status: str) -> DetailStep:
    return DetailStep(
        id="s",
        kind="automatic",
        persona=None,
        skill=None,
        file=None,
        status=status,  # type: ignore[arg-type]
        line="",
        turns=[],
        files=[],
    )


def flow(position: int, *statuses: str) -> DetailWorkflow:
    return DetailWorkflow(
        position=position,
        workflow=f"w{position}",
        template="t",
        version=1,
        type="auto",
        status=None,
        run_id=None,
        steps=[step(s) for s in statuses],
    )


def detail_run(
    workflow: int, cost: str | None, partial: tuple[int, int] | None = None
) -> DetailRun:
    return DetailRun(
        id=new_id(),
        template_name="t",
        template_version=1,
        round=1,
        position=0,
        status="done",
        created_at=AT,
        workflow=workflow,
        cost_usd=None if cost is None else Decimal(cost),
        cost_partial_n=None if partial is None else partial[0],
        cost_partial_m=None if partial is None else partial[1],
    )


def test_totals_is_pure_over_runs_workflows_status_and_build() -> None:
    runs = [detail_run(1, "1.10"), detail_run(2, "2.205", (1, 2)), detail_run(2, None)]
    workflows = [flow(1, "done", "running"), flow(2, "planned"), flow(3)]

    found = totals(runs, workflows, "waiting for her", None)

    assert found.cost_usd == Decimal("3.305")
    assert (found.cost_unrecorded_runs, found.cost_partial_runs) == (ONE, ONE)
    assert [(s.position, s.cost_usd, s.partial_runs) for s in found.by_workflow] == [
        (1, Decimal("1.10"), 0),
        (2, Decimal("2.205"), 1),
        (3, None, 0),
    ]
    assert (found.items_done, found.items_total, found.items_unit) == (ONE, THREE, "steps")
    assert found.needs_you == ONE


def test_totals_with_no_runs_and_a_build_counts_stories() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    build = world.run(initiative, position=2)
    rows = [
        world.row(build, n, path=f"stories[{n}].steps[1]", kind="git.commit", status=s)
        for n, s in enumerate(["done", "planned"], start=1)
    ]
    progress = build_progress(initiative, [build], {build.id: rows})

    found = totals([], [flow(1)], "running", progress)

    assert found.cost_usd is None
    assert (found.items_done, found.items_total, found.items_unit) == (ONE, TWO, "stories")
    assert found.needs_you == 0
