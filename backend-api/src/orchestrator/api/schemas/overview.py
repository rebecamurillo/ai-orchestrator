"""`GET /overview`: the one read Garden makes per instance (SPEC CAP-2; ARCHITECTURE.md § 14).

No field has a default, so every one is required in the contract; nullable exactly where
the overview contract says. `cost_usd` is the run page's headline to the cent, a plain
string rather than `MoneyStr`, which serializes six decimals.
"""

from __future__ import annotations

from typing import Literal
from uuid import UUID

from pydantic import BaseModel

from orchestrator.api.schemas.common import UtcTimestamp
from orchestrator.application.use_cases.overview import Overview
from orchestrator.application.use_cases.overview_runs import OverviewRun


class InstanceOut(BaseModel):
    name: str | None


class OverviewProjectOut(BaseModel):
    id: UUID
    name: str


class EpicCountOut(BaseModel):
    frame: str
    title: str | None
    stories_done: int
    stories_total: int


class OverviewInitiativeOut(BaseModel):
    id: UUID
    project_id: UUID
    name: str
    slug: str
    created_at: UtcTimestamp
    epics: list[EpicCountOut]


class RunningStepOut(BaseModel):
    path: str
    label: str
    kind: str
    story_id: str | None
    story_title: str | None
    model: str | None
    started_at: UtcTimestamp | None


class ParkOut(BaseModel):
    step_path: str | None
    step_label: str | None
    since: UtcTimestamp | None
    reason: str | None


class OverviewRunOut(BaseModel):
    id: UUID
    project_id: UUID
    initiative_id: UUID | None
    status: Literal["running", "needs_you"]
    label: str
    cost_usd: str | None
    steps: list[RunningStepOut]
    park: ParkOut | None

    @classmethod
    def of(cls, run: OverviewRun) -> OverviewRunOut:
        park = run.park
        return cls(
            id=run.id,
            project_id=run.project_id,
            initiative_id=run.initiative_id,
            status=run.status,
            label=run.label,
            cost_usd=run.cost_usd,
            steps=[RunningStepOut(**vars(step)) for step in run.steps],
            park=None if park is None else ParkOut(**vars(park)),
        )


class OverviewOut(BaseModel):
    overview_contract: Literal[1]
    instance: InstanceOut
    read_at: UtcTimestamp
    projects: list[OverviewProjectOut]
    initiatives: list[OverviewInitiativeOut]
    runs: list[OverviewRunOut]

    @classmethod
    def of(cls, overview: Overview) -> OverviewOut:
        return cls(
            overview_contract=1,
            instance=InstanceOut(name=overview.instance_name),
            read_at=overview.read_at,
            projects=[OverviewProjectOut(id=p.id, name=p.name) for p in overview.projects],
            initiatives=[
                OverviewInitiativeOut(
                    id=i.id,
                    project_id=i.project_id,
                    name=i.name,
                    slug=i.slug,
                    created_at=i.created_at,
                    epics=[EpicCountOut(**vars(epic)) for epic in i.epics],
                )
                for i in overview.initiatives
            ],
            runs=[OverviewRunOut.of(run) for run in overview.runs],
        )
