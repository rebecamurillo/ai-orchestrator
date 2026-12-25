"""The header and the lists of the initiative detail (story 6, epic 7).

Pure over what `initiative_views` already read; `auto_files` is the one read that goes further,
through `files_by_epic` and the Run's files tree (read-only; owner option 1, 2026-12-15).
"""

from __future__ import annotations

from collections.abc import Callable
from datetime import datetime
from pathlib import PurePosixPath
from uuid import UUID

from orchestrator.application.rules import conversation, session
from orchestrator.application.rules.signals import row_at
from orchestrator.application.steps import CONVERSATION_KIND
from orchestrator.application.use_cases.initiative_facts import conversation_step
from orchestrator.application.use_cases.initiative_view_types import (
    HubRef,
    Loaded,
    ProjectRef,
    SessionEntry,
    WorkflowFile,
)
from orchestrator.application.use_cases.run_files import RunFilesPorts, in_scope, list_files_tree
from orchestrator.application.use_cases.run_files_by_epic import FilesByEpicPorts, files_by_epic
from orchestrator.domain.entities.initiative import Initiative
from orchestrator.domain.entities.repository import Repository
from orchestrator.domain.entities.run import Run
from orchestrator.domain.errors import Invalid
from orchestrator.domain.ports.repositories import ProjectRepository
from orchestrator.domain.statuses import TERMINAL_RUN


def project_ref(projects: ProjectRepository, initiative: Initiative) -> ProjectRef | None:
    project = projects.get(initiative.project_id)
    return None if project is None else ProjectRef(id=project.id, name=project.name)


def hub_ref(repository: Repository | None) -> HubRef | None:
    return None if repository is None else HubRef(id=repository.id, slug=repository.slug)


def current_step(loaded: Loaded, latest: Run | None) -> str | None:
    """The conversation step the latest Run is on, else the `shown_as: step` entry it runs."""
    if latest is None:
        return None
    step = loaded.facts[latest.id].step
    if step:
        return step
    workflows = loaded.initiative.sequence.workflows
    position = latest.initiative_position
    if position is not None and 0 <= position < len(workflows):
        entry = workflows[position]
        if entry.shown_as == "step":
            return entry.workflow
    return None


def owners(loaded: Loaded) -> list[str]:
    """The `round_steps` of the latest Run at the spec workflow, in order."""
    workflows = loaded.initiative.sequence.workflows
    spec = next(
        (i for i, e in enumerate(workflows) if any(s.kind == CONVERSATION_KIND for s in e.steps)),
        None,
    )
    at = [run for run in loaded.runs if spec is not None and run.initiative_position == spec]
    latest = max(at, key=lambda run: run.created_at, default=None)
    return [] if latest is None else list(conversation.round_list(latest.inputs))


def sessions(loaded: Loaded) -> list[SessionEntry]:
    """One entry per step session and per Run, in creation order, a Run before its sessions."""
    workflows = loaded.initiative.sequence.workflows
    timed: list[tuple[datetime, int, SessionEntry]] = []
    for run in loaded.runs:
        position = run.initiative_position
        name = (
            ""
            if position is None or not 0 <= position < len(workflows)
            else (workflows[position].workflow)
        )
        round_ = run.initiative_round or 1
        timed.append(
            (run.created_at, 0, SessionEntry(name, None, "run", run.id, round_, run.status))
        )
        started = [
            r
            for r in loaded.records.get(run.id, [])
            if r.event == session.SESSION_START
            and r.payload.get(session.SCOPE_KEY) == session.STEP_SCOPE
        ]
        for record in started:
            row = row_at(loaded.rows[run.id], record.path)
            step = (
                conversation_step(row)
                if row is not None and row.kind == CONVERSATION_KIND
                else name
            )
            live = record is started[-1] and run.senior_session and run.status not in TERMINAL_RUN
            state = "open" if live else "closed"
            timed.append(
                (record.at, 1, SessionEntry(name, step, "session", record.id, round_, state))
            )
    timed.sort(key=lambda item: (item[0], item[1]))
    return [entry for _, _, entry in timed]


#: A file of an epic folder the Build tree lists besides the story and `EPIC_FILES` ones.
PROJECT_CONTEXT = "project-context.md"


def _is_working(path: str) -> bool:
    return ".auto" in PurePosixPath(path).parts


def _tree_files(ports: FilesByEpicPorts, run_id: UUID) -> tuple[str, ...]:
    """The files `GET /runs/{id}/files` lists for the Run, under its own admission rules;
    `()` with no worktree, as `files_by_epic` answers."""
    run = ports.runs.get(run_id)
    if run is None or run.worktree_path is None or run.worktrees_removed:
        return ()
    try:
        tree = list_files_tree(RunFilesPorts(runs=ports.runs, workspace=ports.workspace), run_id)
    except Invalid:
        return ()
    return tuple(e.path for e in tree.entries if not e.is_dir and in_scope(e.path, run))


def auto_files(ports: FilesByEpicPorts | None) -> Callable[[UUID], list[WorkflowFile]] | None:
    """`(run_id) -> files`, per epic in list order: its story files, its `EPIC_FILES`, then
    its `project-context.md` and `.auto/` working files from the Run's tree. A path is listed
    once, under the first epic that names it."""
    if ports is None:
        return None

    def files(run_id: UUID) -> list[WorkflowFile]:
        found: dict[str, WorkflowFile] = {}
        tree = _tree_files(ports, run_id)
        for epic in files_by_epic(ports, run_id):
            stories = [s.story_file for s in epic.stories if s.story_file]
            extra = [
                path
                for path in tree
                if path.startswith(f"{epic.folder}/")
                and (_is_working(path) or PurePosixPath(path).name == PROJECT_CONTEXT)
            ]
            for path in [*stories, *epic.files, *extra]:
                if path not in found:
                    found[path] = WorkflowFile(
                        path=path, run_id=run_id, epic=epic.index, working=_is_working(path)
                    )
        return list(found.values())

    return files
