"""`read_overview`: everything Garden draws for one instance, in one read (SPEC CAP-2,
ARCHITECTURE.md G-3 and § 14 A-1..A-5). Writes nothing and derives no status (AD-8).

An initiative carries no status here (A-1). Its epic counts come from its build Run's plan —
the latest Run at `build_index` that is not `cancelled` — and from the project's trajectory
rows (AD-19) of any Run of the same initiative, matched on epic frame and story id.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from orchestrator.application.rules.frames import epic_frame
from orchestrator.application.rules.initiative_status import build_index
from orchestrator.application.use_cases.overview_runs import (
    OverviewPorts,
    OverviewRun,
    SpecFiles,
    open_runs,
    text,
)
from orchestrator.domain.entities.initiative import Initiative
from orchestrator.domain.entities.run import Run
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.entities.trajectory import Trajectory

__all__ = ["OVERVIEW_CONTRACT", "EpicCount", "Overview", "OverviewPorts", "read_overview"]

OVERVIEW_CONTRACT = 1
#: The entry of a build Run's story rows that sit in no `epics[n]` frame.
ROOT = "root"


@dataclass(frozen=True)
class OverviewProject:
    id: UUID
    name: str


@dataclass(frozen=True)
class EpicCount:
    frame: str
    title: str | None
    stories_done: int
    stories_total: int


@dataclass(frozen=True)
class OverviewInitiative:
    id: UUID
    project_id: UUID
    name: str
    slug: str
    created_at: datetime
    epics: tuple[EpicCount, ...]


@dataclass(frozen=True)
class Overview:
    overview_contract: int
    instance_name: str | None
    read_at: datetime
    projects: tuple[OverviewProject, ...]
    initiatives: tuple[OverviewInitiative, ...]
    runs: tuple[OverviewRun, ...]


def read_overview(ports: OverviewPorts, instance_name: str) -> Overview:
    read_at = ports.clock.now()
    projects = sorted(ports.projects.list(), key=lambda p: (p.name, str(p.id)))
    done: dict[UUID, list[Trajectory]] = {
        project.id: ports.trajectories.list_for_project(project.id) for project in projects
    }
    initiatives = tuple(
        _initiative(ports, initiative, done.get(initiative.project_id, []))
        for initiative in ports.initiatives.list()
        if initiative.cancelled_at is None
    )
    return Overview(
        overview_contract=OVERVIEW_CONTRACT,
        instance_name=instance_name.strip() or None,
        read_at=read_at,
        projects=tuple(OverviewProject(id=p.id, name=p.name) for p in projects),
        initiatives=initiatives,
        runs=open_runs(ports),
    )


def _initiative(
    ports: OverviewPorts, initiative: Initiative, trajectories: Sequence[Trajectory]
) -> OverviewInitiative:
    runs = ports.initiative_runs.list_for_initiative(initiative.id)
    build = _build_run(initiative, runs)
    epics: tuple[EpicCount, ...] = ()
    if build is not None:
        run_ids = {run.id for run in runs}
        mine = [t for t in trajectories if t.run_id in run_ids and t.story_id is not None]
        epics = _epics(ports, build, ports.steps.list_for_run(build.id), mine)
    return OverviewInitiative(
        id=initiative.id,
        project_id=initiative.project_id,
        name=initiative.name,
        slug=initiative.slug,
        created_at=initiative.created_at,
        epics=epics,
    )


def _build_run(initiative: Initiative, runs: Sequence[Run]) -> Run | None:
    index = build_index(initiative)
    if index is None:
        return None
    return max(
        (r for r in runs if r.initiative_position == index and r.status != "cancelled"),
        key=lambda run: run.created_at,
        default=None,
    )


def _frame_of(path: str) -> str:
    return epic_frame(path) or ROOT


def _epics(
    ports: OverviewPorts, build: Run, rows: Sequence[StepRun], done: Sequence[Trajectory]
) -> tuple[EpicCount, ...]:
    stories: dict[str, set[str]] = {}
    for row in sorted(rows, key=lambda r: r.seq):
        frame = _frame_of(row.path)
        if frame == ROOT and row.story_id is None:
            continue
        found = stories.setdefault(frame, set())
        if row.story_id is not None:
            found.add(row.story_id)
    recorded: dict[str, set[str]] = {}
    for trajectory in done:
        recorded.setdefault(_frame_of(trajectory.frame), set()).add(str(trajectory.story_id))
    files = SpecFiles(ports.workspace, build)
    folder = text(build.inputs, "initiative_folder")
    return tuple(
        EpicCount(
            frame=frame,
            title=_epic_title(files, folder, frame),
            stories_done=len(ids & recorded.get(frame, set())),
            stories_total=len(ids),
        )
        for frame, ids in stories.items()
    )


def _epic_title(files: SpecFiles, folder: str | None, frame: str) -> str | None:
    if frame == ROOT:
        return None
    entry = files.epic(folder, frame)
    return None if entry is None else text(entry, "title")
