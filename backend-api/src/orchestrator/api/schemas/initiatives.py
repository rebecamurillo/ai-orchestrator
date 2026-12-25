"""The initiative list, detail and action-body wire shapes (`/initiatives`, SPEC CAP-4, CAP-5)."""

from __future__ import annotations

from typing import Literal
from uuid import UUID

from pydantic import BaseModel, ConfigDict

from orchestrator.api.schemas.common import MoneyStr, StorableText, UtcTimestamp
from orchestrator.api.schemas.initiative_detail import (
    DetailStepOut,
    DetailWorkflowOut,
    HubRefOut,
    ProjectRefOut,
    SessionEntryOut,
    StepFileOut,
    TurnOut,
)
from orchestrator.api.schemas.signals import StopNumber
from orchestrator.application.rules.attention import Attention
from orchestrator.application.rules.initiative_status import InitiativeStatusValue
from orchestrator.application.use_cases.initiative_view_types import (
    Column,
    DetailRun,
    InitiativeDetail,
    InitiativeList,
    InitiativeRow,
    InitiativeTotals,
    ListCounts,
    WorkflowCost,
    WorkflowFoot,
    WorkflowState,
)
from orchestrator.domain.statuses import RunStatus

__all__ = [
    "ColumnOut",
    "DetailStepOut",
    "DetailWorkflowOut",
    "InitiativeDetailOut",
    "InitiativeIn",
    "InitiativeListOut",
    "InitiativeRowOut",
    "InitiativeTotalsOut",
    "ReopenIn",
    "ReopenOut",
    "StartNextIn",
    "StepFileOut",
    "TurnOut",
    "WorkflowCostOut",
]


class ColumnOut(BaseModel):
    workflow: str
    type: str

    @classmethod
    def of(cls, column: Column) -> ColumnOut:
        return cls(workflow=column.workflow, type=column.type)


class WorkflowFootOut(BaseModel):
    workflow: str
    type: str
    state: WorkflowState | None

    @classmethod
    def of(cls, foot: WorkflowFoot) -> WorkflowFootOut:
        return cls(workflow=foot.workflow, type=foot.type, state=foot.state)


class ListCountsOut(BaseModel):
    ongoing: int
    need_you: int
    oldest_wait_at: UtcTimestamp | None
    cancelled: int

    @classmethod
    def of(cls, counts: ListCounts) -> ListCountsOut:
        return cls(
            ongoing=counts.ongoing,
            need_you=counts.need_you,
            oldest_wait_at=counts.oldest_wait_at,
            cancelled=counts.cancelled,
        )


class RowCoreOut(BaseModel):
    id: UUID
    project_id: UUID
    project_name: str
    repository_id: UUID
    repo_tag: list[str]
    slug: str
    name: str
    status: InitiativeStatusValue
    step: str
    reason: str
    workflow: str
    position: int
    workflow_count: int
    line: str
    progress: str
    attention: Attention | None
    updated_at: UtcTimestamp


def _core(row: InitiativeRow) -> dict[str, object]:
    return {
        "id": row.id,
        "project_id": row.project_id,
        "project_name": row.project_name,
        "repository_id": row.repository_id,
        "repo_tag": list(row.repo_tag),
        "slug": row.slug,
        "name": row.name,
        "status": row.status,
        "step": row.step,
        "reason": row.reason,
        "workflow": row.workflow,
        "position": row.position,
        "workflow_count": row.workflow_count,
        "line": row.line,
        "progress": row.progress,
        "attention": row.attention,
        "updated_at": row.updated_at,
    }


class InitiativeRowOut(RowCoreOut):
    workflows: list[WorkflowFootOut]

    @classmethod
    def of(cls, row: InitiativeRow) -> InitiativeRowOut:
        return cls(**_core(row), workflows=[WorkflowFootOut.of(foot) for foot in row.workflows])  # type: ignore[arg-type]


class InitiativeListOut(BaseModel):
    """`GET /initiatives`: rows, the shown workflows as columns, and the counts."""

    items: list[InitiativeRowOut]
    columns: list[ColumnOut]
    counts: ListCountsOut
    next_cursor: str | None = None

    @classmethod
    def of(cls, view: InitiativeList) -> InitiativeListOut:
        return cls(
            items=[InitiativeRowOut.of(row) for row in view.items],
            columns=[ColumnOut.of(column) for column in view.columns],
            counts=ListCountsOut.of(view.counts),
        )


class DetailRunOut(BaseModel):
    id: UUID
    template_name: str
    template_version: int
    round: int
    position: int
    status: RunStatus
    created_at: UtcTimestamp
    workflow: int
    wall_clock_seconds: int | None
    cost_usd: MoneyStr | None
    cost_partial_n: int | None
    cost_partial_m: int | None

    @classmethod
    def of(cls, run: DetailRun) -> DetailRunOut:
        return cls(
            id=run.id,
            template_name=run.template_name,
            template_version=run.template_version,
            round=run.round,
            position=run.position,
            status=run.status,
            created_at=run.created_at,
            workflow=run.workflow,
            wall_clock_seconds=run.wall_clock_seconds,
            cost_usd=run.cost_usd,
            cost_partial_n=run.cost_partial_n,
            cost_partial_m=run.cost_partial_m,
        )


class WorkflowCostOut(BaseModel):
    """One shown workflow's share of the initiative's cost, every round."""

    position: int
    cost_usd: MoneyStr | None
    partial_runs: int

    @classmethod
    def of(cls, share: WorkflowCost) -> WorkflowCostOut:
        return cls(
            position=share.position, cost_usd=share.cost_usd, partial_runs=share.partial_runs
        )


class InitiativeTotalsOut(BaseModel):
    """The initiative's money and counts, computed in the back end (ARCH-1)."""

    cost_usd: MoneyStr | None
    cost_unrecorded_runs: int
    cost_partial_runs: int
    by_workflow: list[WorkflowCostOut]
    items_done: int
    items_total: int
    items_unit: Literal["stories", "steps"]
    needs_you: int

    @classmethod
    def of(cls, totals: InitiativeTotals) -> InitiativeTotalsOut:
        return cls(
            cost_usd=totals.cost_usd,
            cost_unrecorded_runs=totals.cost_unrecorded_runs,
            cost_partial_runs=totals.cost_partial_runs,
            by_workflow=[WorkflowCostOut.of(share) for share in totals.by_workflow],
            items_done=totals.items_done,
            items_total=totals.items_total,
            items_unit=totals.items_unit,
            needs_you=totals.needs_you,
        )


class InitiativeDetailOut(RowCoreOut):
    """`GET /initiatives/{id}`: the row's fields, with `workflows` carrying steps and Runs."""

    workflows: list[DetailWorkflowOut]
    first_message: str
    round: int
    created_at: UtcTimestamp
    cancelled_at: UtcTimestamp | None
    branch_cleanup_error: str | None
    pr_merged_at: UtcTimestamp | None
    package: str
    sha: str
    park_seq: int
    runs: list[DetailRunOut]
    project: ProjectRefOut | None
    hub: HubRefOut | None
    folder: str
    sequence_fixed_at: UtcTimestamp | None
    current_position: int
    current_step: str | None
    last_opened_at: UtcTimestamp | None
    owners: list[str]
    sessions: list[SessionEntryOut]
    totals: InitiativeTotalsOut

    @classmethod
    def of(cls, detail: InitiativeDetail) -> InitiativeDetailOut:
        return cls(
            **_core(detail.row),  # type: ignore[arg-type]
            workflows=[DetailWorkflowOut.of(w) for w in detail.workflows],
            first_message=detail.first_message,
            round=detail.round,
            created_at=detail.created_at,
            cancelled_at=detail.cancelled_at,
            branch_cleanup_error=detail.branch_cleanup_error,
            pr_merged_at=detail.pr_merged_at,
            package=detail.package,
            sha=detail.sha,
            park_seq=detail.park_seq,
            runs=[DetailRunOut.of(run) for run in detail.runs],
            project=None if detail.project is None else ProjectRefOut.of(detail.project),
            hub=None if detail.hub is None else HubRefOut.of(detail.hub),
            folder=detail.folder,
            sequence_fixed_at=detail.sequence_fixed_at,
            current_position=detail.current_position,
            current_step=detail.current_step,
            last_opened_at=detail.last_opened_at,
            owners=list(detail.owners),
            sessions=[SessionEntryOut.of(entry) for entry in detail.sessions],
            totals=InitiativeTotalsOut.of(detail.totals),
        )


class InitiativeIn(BaseModel):
    """`POST /initiatives`: the Project, the name that becomes the slug, the first turn."""

    model_config = ConfigDict(extra="forbid")

    project_id: UUID
    name: str
    first_message: str


class StartNextIn(BaseModel):
    """`POST /initiatives/{id}/start-next`: the stop the operator saw."""

    model_config = ConfigDict(extra="forbid")

    park_seq: StopNumber


class ReopenIn(BaseModel):
    """`POST /initiatives/{id}/reopen`: the step and the reason that opens its round."""

    model_config = ConfigDict(extra="forbid")

    step: str
    reason: StorableText


class ReopenOut(BaseModel):
    run_id: UUID
    round: int
