"""One Story frame as the walker reads it, and the two facts every row of it needs (AD-17).

Split out of `use_cases/walk.py`, which is at the 400-line cap `backend-api/AGENTS.md`
declares and `tests/unit/test_source_limits.py` enforces. The seam is the one the walk
already had: `walk.py` owns *what runs next and how a Run ends*, and this module owns *what
one row's Story frame says*, which is read once per row and handed over as frozen values.

Why any of it exists is unchanged from where it was written. A row a `verify` step sent back
needs facts about a *different* row (FR-10), AD-17's rule needs every row of the Story frame,
and AD-9 closes `StepContext`'s field list — so the frame's rows and attempts are read once,
in the one place holding both the rows and the repositories, and travel as values on
`RunEnvironment`/`StepPorts` (AD-8).

`frame_anchors` takes the `Git` port rather than the walk's own bundle: it needs exactly one
field of it, and a function that asked for the whole bundle would make this module depend on
the half of `walk.py` that imports it.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from pathlib import Path, PurePosixPath
from uuid import UUID

from orchestrator.application.rules import protected_paths
from orchestrator.application.rules.frames import rows_in_frame
from orchestrator.application.steps import (
    AGENT_KIND,
    COMMIT_KIND,
    CONVERSATION_KIND,
    WORKDIR_KEY,
)
from orchestrator.application.steps.context import RunEnvironment
from orchestrator.application.templates.agent_row import SPEC_FOLDER_KEY
from orchestrator.application.use_cases.writers import WriterPorts
from orchestrator.domain.entities.attempt import Attempt, agent_attempts
from orchestrator.domain.entities.run import Run
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.ports.git import Git

#: The Run input a Template with an epic loop binds its epic list under (AD-17's
#: `{initiative_folder}`). A plan below that level declares none, and a Run without one
#: freezes no `epics.yaml`.
INITIATIVE_FOLDER_INPUT = "initiative_folder"

#: The Run input naming the initiative's own folder under `initiative_folder`.
SLUG_INPUT = "slug"


@dataclass(frozen=True)
class WalkFrame:
    """One Story frame as the walker read it: its rows, and every attempt they recorded.

    Read once per row: three questions are asked of it — the commit the frame started at, the
    tests its first attempt froze, the ranges its dispatches recorded — over the same rows.
    """

    rows: tuple[StepRun, ...] = ()
    attempts: tuple[Attempt, ...] = ()


def read_frame(ports: WriterPorts, run_id: UUID, row: StepRun) -> WalkFrame:
    """The row's frame, in plan order then attempt order; empty outside a frame (AD-9).

    Only `agent` attempts: a consult's or a session's range is never an AD-17 range (AD-21).
    """
    if row.frame is None:
        return WalkFrame()
    rows = tuple(rows_in_frame(ports.steps.list_for_run(run_id), row.frame))
    return WalkFrame(
        rows=rows,
        attempts=tuple(
            agent_attempts(
                attempt for entry in rows for attempt in ports.attempts.list_for_row(entry.id)
            )
        ),
    )


def frame_anchors(  # noqa: PLR0913 — the frame, plus the two Run-wide facts it cannot hold
    git: Git,
    run: Run,
    environment: RunEnvironment,
    frame: WalkFrame,
    row: StepRun | None = None,
    *,
    talk_rows: Sequence[StepRun] | None = None,
    declared: tuple[str, ...] = (),
) -> protected_paths.FrameAnchors:
    """AD-17's anchor set and the frame's agent ranges, resolved once for two readers.

    Called from the only place holding both the frame's rows and the repositories (AD-8).
    The tail reads the anchor set off `RunEnvironment`; the commit-guard reaches the whole
    object through the port it already calls.

    `row` is the row about to run, and the one thing read off it is its `workdir`: a frame's
    attempts recorded their SHAs in whichever tree the `agent` row worked in, so the tree the
    ranges are diffed in is the one *this* row names (AD-17's dual-tree amendment, H4). A
    frame is expected to keep one tree throughout — H3's templates give an epic's `agent` and
    `git.commit` rows the same `workdir` — and `None` is every caller that predates this.

    `talk_rows` are the rows the nearest `conversation` is looked up in, `frame.rows` when
    omitted; outside a loop the frame is empty and the caller passes the Run's rows.
    `declared` is `commit_declared`'s answer, and is dropped on the interactive lane (R1).
    """
    interactive = run.lane == "interactive"
    searched = frame.rows if talk_rows is None else talk_rows
    return protected_paths.FrameAnchors(
        git=git,
        worktree=Path(run.worktree_path or ""),
        anchors=protected_paths.build(
            spec_folders=_spec_folders(environment, frame.rows),
            initiative_folder=str(run.inputs.get(INITIATIVE_FOLDER_INPUT) or ""),
            frozen_test_files=_frozen_test_files(frame.attempts),
        ),
        ranges=_agent_ranges(frame.attempts),
        workdir=row_workdir(row),
        interactive=interactive,
        allowed=_allowed(run, searched, row) if interactive else (),
        declared=() if interactive else declared,
    )


#: A row in one of these never ran, so its `writes` let nothing through.
_NOT_RUN = frozenset({"planned", "queued", "skipped"})


def commit_declared(rows: Sequence[StepRun], row: StepRun) -> tuple[str, ...]:
    """The `writes` of every `agent` row that ran between the previous `git.commit` and `row`.

    Issue #120, owner decision 2026-12-31 (option b). Plan order; the paths are the ones the
    planner resolved, so they are exactly what the agent tail let through for those rows.
    """
    ordered = sorted(rows, key=lambda r: r.seq)
    since = max((r.seq for r in ordered if r.kind == COMMIT_KIND and r.seq < row.seq), default=-1)
    return tuple(
        path
        for r in ordered
        if r.kind == AGENT_KIND and since < r.seq < row.seq and r.status not in _NOT_RUN
        for path in protected_paths.declared(r.with_resolved)
    )


def _allowed(run: Run, rows: Sequence[StepRun], row: StepRun | None) -> tuple[str, ...]:
    """The patterns the nearest `conversation` row at or before `row` declares (R1)."""
    if row is None:
        return ()
    talks = [
        c
        for c in sorted(rows, key=lambda r: r.seq)
        if c.kind == CONVERSATION_KIND and c.seq <= row.seq
    ]
    if not talks:
        return ()
    return protected_paths.folder_patterns(
        protected_paths.declared(talks[-1].with_resolved),
        str(run.inputs.get(INITIATIVE_FOLDER_INPUT) or ""),
        str(run.inputs.get(SLUG_INPUT) or ""),
    )


def row_workdir(row: StepRun | None) -> str:
    """The submodule this row runs in, normalised, or `""` — the same reading
    `steps/agent_workdir.py::declared` does, over the same resolved key (AD-9)."""
    written = str(row.with_resolved.get(WORKDIR_KEY) or "").strip() if row is not None else ""
    return str(PurePosixPath(written)) if written else ""


def frame_start_sha(attempts: Sequence[Attempt]) -> str | None:
    """The commit the row's Story frame started at, in AD-17's own words: the frame's
    lowest-`n` attempt that *has* a `start_sha`. Reading past the attempts that recorded none
    is the whole rule: a Story frame's first row is `git.sync`, which records no commit, so an
    answer taken from the first row that merely *has* an attempt would always be `None`."""
    return next((attempt.start_sha for attempt in attempts if attempt.start_sha is not None), None)


def _spec_folders(environment: RunEnvironment, rows: Sequence[StepRun]) -> tuple[str, ...]:
    """Every spec folder this frame touches: the Run's own input, and each row's resolved one."""
    folders = {environment.spec_folder or ""}
    folders.update(str(row.with_resolved.get(SPEC_FOLDER_KEY) or "") for row in rows)
    return tuple(sorted(folder for folder in folders if folder))


def _frozen_test_files(attempts: Sequence[Attempt]) -> tuple[str, ...]:
    """AD-17: the `frozen_test_files` of the frame's lowest-`n` attempt with a `start_sha`."""
    for attempt in attempts:
        if attempt.start_sha is not None:
            return attempt.frozen_test_files or ()
    return ()


def _agent_ranges(attempts: Sequence[Attempt]) -> tuple[tuple[str, str], ...]:
    """Every agent range the frame recorded: an attempt that started *and* came back.
    `end_sha` is written by the agent tail alone, so an attempt carrying both SHAs is a
    dispatch and nothing else — the scope AD-17 gives the commit-guard."""
    return tuple(
        (attempt.start_sha, attempt.end_sha)
        for attempt in attempts
        if attempt.start_sha is not None and attempt.end_sha is not None
    )
