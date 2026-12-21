"""The open-Run half of the overview Garden reads (SPEC CAP-2, ARCHITECTURE.md § 14 A-2..A-4).

Pure. Every listed Run costs a fixed number of reads (G-3): its rows, the attempts of its
`running` rows, its gate records when `needs_you`, its spec files once per file, and one
`metrics_read.run_metrics` — called through the module attribute so the budget test can
count it. A title is the spec file's own `title` or null, never a fallback.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Literal
from uuid import UUID

from orchestrator.application.rules.frames import epic_frame
from orchestrator.application.rules.signals import row_at
from orchestrator.application.spec_folder import Entry, join, read_entries
from orchestrator.application.steps.context import WorkspaceFactory
from orchestrator.application.use_cases import initiative_totals, metrics_read
from orchestrator.application.use_cases.metrics_read import MetricsQueryPorts
from orchestrator.domain.entities.run import Run
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.ports.clock import Clock
from orchestrator.domain.ports.initiative_runs import InitiativeRunReads
from orchestrator.domain.ports.initiatives import InitiativeRepository
from orchestrator.domain.ports.repositories import (
    AttemptRepository,
    GateRecordRepository,
    ProjectRepository,
    RunRepository,
    StepRunRepository,
)
from orchestrator.domain.ports.trajectories import TrajectoryRepository
from orchestrator.domain.ports.workspace import Workspace, WorkspaceError

EPICS_FILE = "epics.yaml"
STORIES_FILE = "stories.yaml"
CENT = Decimal("0.01")
OpenStatus = Literal["running", "needs_you"]
OPEN_STATUSES: tuple[OpenStatus, ...] = ("running", "needs_you")


@dataclass(frozen=True)
class OverviewPorts:
    projects: ProjectRepository
    initiatives: InitiativeRepository
    runs: RunRepository
    initiative_runs: InitiativeRunReads
    steps: StepRunRepository
    attempts: AttemptRepository
    records: GateRecordRepository
    trajectories: TrajectoryRepository
    workspace: WorkspaceFactory
    clock: Clock
    metrics: MetricsQueryPorts


@dataclass(frozen=True)
class RunningStep:
    path: str
    label: str
    kind: str
    story_id: str | None
    story_title: str | None
    model: str | None
    started_at: datetime | None


@dataclass(frozen=True)
class Park:
    step_path: str | None
    step_label: str | None
    since: datetime | None
    reason: str | None


@dataclass(frozen=True)
class OverviewRun:
    id: UUID
    project_id: UUID
    initiative_id: UUID | None
    status: OpenStatus
    label: str
    cost_usd: str | None
    steps: tuple[RunningStep, ...]
    park: Park | None


def text(mapping: Mapping[str, Any], key: str) -> str | None:
    """`mapping[key]` when it is a non-empty string, else `None`."""
    value = mapping.get(key)
    return value if isinstance(value, str) and value else None


def epic_index(frame: str) -> int:
    """`epics[3]` -> 3; `frame` is what `epic_frame` returned, so it ends in `[n]`."""
    return int(frame.rpartition("[")[2].removesuffix("]"))


class SpecFiles:
    """A Run's list files, each read at most once through its `Workspace`.

    No workspace (no worktree, or one already removed), an absent or unreadable file
    (`WorkspaceError`) and a file that is not a list all read as no entries.
    """

    def __init__(self, factory: WorkspaceFactory, run: Run) -> None:
        self._factory = factory
        self._root = None if run.worktrees_removed else run.worktree_path
        self._workspace: Workspace | None = None
        self._read: dict[str, tuple[Entry, ...]] = {}

    def entries(self, path: str) -> tuple[Entry, ...]:
        if self._root is None:
            return ()
        if path not in self._read:
            self._read[path] = self._load(path)
        return self._read[path]

    def epic(self, initiative_folder: str | None, frame: str) -> Entry | None:
        """The `epics.yaml` entry an `epics[n]` frame names, or `None`."""
        if initiative_folder is None:
            return None
        entries = self.entries(join(initiative_folder, EPICS_FILE))
        index = epic_index(frame)
        return entries[index] if 0 <= index < len(entries) else None

    def _load(self, path: str) -> tuple[Entry, ...]:
        if self._workspace is None:
            self._workspace = self._factory(self._root)
        try:
            # Lenient: one agent-written non-UTF-8 file must not fail every instance read.
            found = self._workspace.read_lenient(path)
        except WorkspaceError:
            return ()
        return read_entries(found or "") or ()


def open_runs(ports: OverviewPorts) -> tuple[OverviewRun, ...]:
    """Every `running` and `needs_you` Run, ordered by id."""
    # Two list reads, two snapshots: a Run that parks between them is in both, and the later
    # (`needs_you`) read wins so its id is listed once.
    listed = {
        run.id: (run, status)
        for status in OPEN_STATUSES
        for run in ports.runs.list_by_status(status)
    }
    return tuple(
        _open_run(ports, run, status)
        for run, status in sorted(listed.values(), key=lambda pair: pair[0].id)
    )


def _open_run(ports: OverviewPorts, run: Run, status: OpenStatus) -> OverviewRun:
    rows = ports.steps.list_for_run(run.id)
    steps: tuple[RunningStep, ...] = ()
    if status == "running":
        files = SpecFiles(ports.workspace, run)
        steps = tuple(_step(ports, run, row, files) for row in rows if row.status == "running")
    return OverviewRun(
        id=run.id,
        project_id=run.project_id,
        initiative_id=run.initiative_id,
        status=status,
        label=run.label or str(run.inputs.get("base_branch") or ""),
        cost_usd=_cost(ports.metrics, run.id),
        steps=steps,
        park=_park(ports, run, rows) if status == "needs_you" else None,
    )


def _cost(ports: MetricsQueryPorts, run_id: UUID) -> str | None:
    """The run page's headline `cost.gateway`, half-up to the cent, as a string."""
    cost = initiative_totals.run_cost(metrics_read.run_metrics(ports, run_id, None)).cost_usd
    return None if cost is None else str(cost.quantize(CENT, rounding=ROUND_HALF_UP))


def _step(ports: OverviewPorts, run: Run, row: StepRun, files: SpecFiles) -> RunningStep:
    open_attempt = max(
        (a for a in ports.attempts.list_for_row(row.id) if a.ended_at is None),
        key=lambda attempt: attempt.n,
        default=None,
    )
    return RunningStep(
        path=row.path,
        label=row.label,
        kind=row.kind,
        story_id=row.story_id,
        story_title=_story_title(run, row, files),
        model=None if open_attempt is None else open_attempt.model,
        started_at=None if open_attempt is None else open_attempt.started_at,
    )


def _story_title(run: Run, row: StepRun, files: SpecFiles) -> str | None:
    if row.story_id is None:
        return None
    folder = _story_folder(run, row, files)
    if folder is None:
        return None
    for entry in files.entries(join(folder, STORIES_FILE)):
        if _id_of(entry) == row.story_id:
            return text(entry, "title")
    return None


def _id_of(entry: Entry) -> str | None:
    """The entry's scalar id as the planner writes it; a non-scalar id (a YAML alias chain
    `str()` would expand exponentially) names no story."""
    value = entry.get("id")
    return str(value) if isinstance(value, str | int | float) else None


def _story_folder(run: Run, row: StepRun, files: SpecFiles) -> str | None:
    """The spec folder whose `stories.yaml` names the row's story."""
    frame = epic_frame(row.path)
    if frame is None:
        return text(run.inputs, "spec_folder")
    initiative = text(run.inputs, "initiative_folder")
    epic = files.epic(initiative, frame)
    spec = None if epic is None else text(epic, "spec_folder")
    return None if initiative is None or spec is None else join(initiative, spec)


def _park(ports: OverviewPorts, run: Run, rows: list[StepRun]) -> Park:
    row = row_at(rows, run.park_path)
    since = max(
        (r.at for r in ports.records.list_for_run(run.id) if r.event == run.park_kind),
        default=None,
    )
    return Park(
        step_path=run.park_path,
        step_label=None if row is None else row.label,
        since=since,
        reason=run.park_reason or None,
    )
