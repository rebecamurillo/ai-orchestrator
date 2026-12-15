"""Run cost and the initiative totals on the initiative read (ARCH-1, UI-6).

A run's cost is the run-scope `cost.gateway` value `GET /runs/{id}/metrics` serves for it,
read through `metrics_read.run_metrics` once per run and never recomputed here; the run
columns `gateway_spend_usd` / `gateway_reported` are a different figure and are not read.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from decimal import Decimal
from typing import Literal
from uuid import UUID

from orchestrator.application.metrics.values import PARTIAL
from orchestrator.application.rules.initiative_status import build_index
from orchestrator.application.use_cases import metrics_read
from orchestrator.application.use_cases.initiative_view_types import (
    DetailRun,
    DetailWorkflow,
    InitiativeTotals,
    WorkflowCost,
)
from orchestrator.application.use_cases.metrics_read import MetricsQueryPorts, RunMetrics
from orchestrator.application.use_cases.run_view_types import Progress
from orchestrator.application.use_cases.run_views_summary import progress
from orchestrator.domain.entities.initiative import Initiative
from orchestrator.domain.entities.run import Run
from orchestrator.domain.entities.step_run import StepRun

WAITING = "waiting for her"


@dataclass(frozen=True)
class RunCost:
    cost_usd: Decimal | None
    partial_n: int | None
    partial_m: int | None


UNRECORDED = RunCost(None, None, None)


def run_cost(metrics: RunMetrics) -> RunCost:
    """The first run-scope `cost.gateway` item — the one the run page renders."""
    item = next(
        (i for i in metrics.items if i.metric_id == "cost.gateway" and i.scope_type == "run"),
        None,
    )
    if item is None or item.value_num is None:
        return UNRECORDED
    if item.missing == PARTIAL:
        return RunCost(item.value_num, item.partial_n, item.partial_m)
    return RunCost(item.value_num, None, None)


def read_costs(ports: MetricsQueryPorts | None, runs: Sequence[Run]) -> dict[UUID, RunCost]:
    if ports is None:
        return {run.id: UNRECORDED for run in runs}
    return {run.id: run_cost(metrics_read.run_metrics(ports, run.id, None)) for run in runs}


def build_progress(
    initiative: Initiative, runs: Sequence[Run], rows: Mapping[UUID, Sequence[StepRun]]
) -> Progress | None:
    index = build_index(initiative)
    if index is None:
        return None
    build = max(
        (run for run in runs if run.initiative_position == index),
        key=lambda run: run.created_at,
        default=None,
    )
    if build is None:
        return None
    return progress(build, rows[build.id])


def _sum(runs: Sequence[DetailRun]) -> Decimal | None:
    figures = [run.cost_usd for run in runs if run.cost_usd is not None]
    return sum(figures, Decimal(0)) if figures else None


def _partial(runs: Sequence[DetailRun]) -> int:
    return sum(1 for run in runs if run.cost_partial_n is not None)


def totals(
    runs: Sequence[DetailRun],
    workflows: Sequence[DetailWorkflow],
    status: str,
    build: Progress | None,
) -> InitiativeTotals:
    by_workflow = tuple(
        WorkflowCost(
            position=flow.position,
            cost_usd=_sum(at := [run for run in runs if run.workflow == flow.position]),
            partial_runs=_partial(at),
        )
        for flow in workflows
    )
    unit: Literal["stories", "steps"] = "steps"
    steps = [step for flow in workflows for step in flow.steps]
    done, total = sum(1 for s in steps if s.status == "done"), len(steps)
    if build is not None:
        done, total, unit = build.stories_done, build.stories_total, "stories"
    return InitiativeTotals(
        cost_usd=_sum(runs),
        cost_unrecorded_runs=sum(1 for run in runs if run.cost_usd is None),
        cost_partial_runs=_partial(runs),
        by_workflow=by_workflow,
        items_done=done,
        items_total=total,
        items_unit=unit,
        needs_you=1 if status == WAITING else 0,
    )
