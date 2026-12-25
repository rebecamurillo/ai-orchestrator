"""The repository ports: how a use case reaches stored entities without naming a database.

One `Protocol` per entity. A repository takes and returns domain entities, never rows and
never a session: `application/` may not import `sqlalchemy` (AD-2), and a use case written
against these methods runs unchanged over the in-memory fakes in `tests/unit/fakes/` and
over the SQLAlchemy adapters in `infrastructure/db/repositories/`.

Reads return `None` for "not stored"; deciding that a missing Project is a `NotFound` is a
rule, and rules live in `application/`.
"""

from __future__ import annotations

from datetime import datetime
from typing import Protocol, runtime_checkable
from uuid import UUID

from orchestrator.domain.entities.attempt import Attempt
from orchestrator.domain.entities.chat_thread import (
    ChatBuildNotice,
    ChatNotice,
    ChatThread,
    ChatThreadState,
    NoticeState,
)
from orchestrator.domain.entities.gate_record import GateRecord
from orchestrator.domain.entities.project import Project
from orchestrator.domain.entities.project_channel import ProjectChannel
from orchestrator.domain.entities.repository import Repository
from orchestrator.domain.entities.run import Run
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.ports.chat import ChatProvider
from orchestrator.domain.statuses import RunStatus


@runtime_checkable
class ProjectRepository(Protocol):
    """Stored Projects, by id and by slug."""

    def add(self, project: Project) -> None:
        """Store a Project that does not exist yet."""
        ...

    def get(self, project_id: UUID) -> Project | None:
        """The Project with this id, or `None`."""
        ...

    def get_by_slug(self, slug: str) -> Project | None:
        """The Project with this slug, or `None` — the slug is unique per instance."""
        ...

    def list(self) -> list[Project]:
        """Every stored Project, ordered by `name`."""
        ...

    def update(self, project: Project) -> None:
        """Replace the stored Project with this one, matched on its id."""
        ...


@runtime_checkable
class ProjectChannelRepository(Protocol):
    """Stored chat channels, at most one per Project. No row means `off` (AD-25)."""

    def get(self, project_id: UUID) -> ProjectChannel | None:
        """This Project's channel, or `None`."""
        ...

    def get_current(self, project_id: UUID) -> ProjectChannel | None:
        """This Project's channel as stored now, never a copy the session already holds."""
        ...

    def list_all(self) -> list[ProjectChannel]:
        """Every stored channel, ordered by `project_id`."""
        ...

    def put(self, channel: ProjectChannel) -> None:
        """Store this Project's channel, replacing any stored one."""
        ...

    def delete(self, project_id: UUID) -> None:
        """Remove this Project's channel; nothing stored is not an error."""
        ...


@runtime_checkable
class RepositoryRepository(Protocol):
    """Stored Repositories, each scoped to the Project it is nested under."""

    def add(self, repository: Repository) -> None:
        """Store a Repository that does not exist yet."""
        ...

    def get(self, repository_id: UUID) -> Repository | None:
        """The Repository with this id, or `None`."""
        ...

    def list_by_project(self, project_id: UUID) -> list[Repository]:
        """Every Repository stored under this Project, ordered by creation time."""
        ...

    def update(self, repository: Repository) -> None:
        """Replace the stored Repository with this one, matched on its id."""
        ...


@runtime_checkable
class RunRepository(Protocol):
    """Stored Runs. Every status write on a Run goes through `update` (AD-8)."""

    def add(self, run: Run) -> None:
        """Store a Run that does not exist yet."""
        ...

    def get(self, run_id: UUID) -> Run | None:
        """The Run with this id, or `None`."""
        ...

    def get_for_update(self, run_id: UUID) -> Run | None:
        """`get`, under a row lock held until the unit of work ends.

        Two writers that decide on a Run's status read it this way, so the second one sees
        what the first committed instead of a snapshot taken before it.
        """
        ...

    def update(self, run: Run) -> None:
        """Replace the stored Run with this one, matched on its id.

        The label columns stay as stored; `set_label` is their only writer.
        """
        ...

    def set_label(self, run_id: UUID, label: str, by_operator: bool) -> None:
        """Write the two label columns under the Run's row lock; the only writer of them
        after `add`."""
        ...

    def list_by_status(self, status: RunStatus) -> list[Run]:
        """Every Run in this status, newest first — what the queue view reads."""
        ...

    def list_by_repository_non_terminal(self, repository_id: UUID) -> list[Run]:
        """Every Run against this Repository that has not finished, newest first.

        Not finished means `status not in TERMINAL_RUN`: the set a second Run against the
        same Repository has to be checked against.
        """
        ...

    def list_dependents(self, run_id: UUID) -> list[Run]:
        """Every queued Run whose `after_run_ids` contain `run_id`, `engine_ref` empty.

        The fan-in read AD-12 asks a terminal transition to make (spine amendment,
        2026-09-23). `engine_ref == {}` is what keeps an already-enqueued dependent out:
        resolution only ever considers Runs the engine has never seen, which is also why
        nothing clears `after_run_ids`. `status == "queued"` keeps out the dependent that
        is already parked on a dependency (AD-13 gives it Continue and Cancel, not a
        second automatic resolution) and the one that was cancelled.
        """
        ...

    # Declared last on purpose: the name `list` shadows the builtin for the rest of this
    # class body, so every `list[Run]` annotation above has to be read before it is bound.
    def list(self, *, project_id: UUID | None = None) -> list[Run]:
        """Every stored Run, newest first; scoped to one Project when asked.

        `project_id` is the Board's only filter (SPEC CAP-14). Newest first means
        `created_at` descending with `id` descending as the tiebreak — UUIDv7 sorts by
        creation, so two Runs created in the same millisecond still have one order.
        """
        ...


@runtime_checkable
class StepRunRepository(Protocol):
    """The planned rows of a Run, keyed by `seq` within it."""

    def add_many(self, steps: list[StepRun]) -> None:
        """Store a whole plan at once — a plan is written in one unit of work (AD-7)."""
        ...

    def get_by_seq(self, run_id: UUID, seq: int) -> StepRun | None:
        """The row of this Run at this `seq`, or `None`."""
        ...

    def list_for_run(self, run_id: UUID) -> list[StepRun]:
        """Every row of this Run, ordered by `seq`."""
        ...

    def list_for_run_current(self, run_id: UUID) -> list[StepRun]:
        """`list_for_run` as stored now, never a copy the session already holds."""
        ...

    def update(self, step: StepRun) -> None:
        """Replace the stored row with this one, matched on its id."""
        ...

    def list_running(self) -> list[StepRun]:
        """Every row in `running`, across Runs, ordered by `run_id` then `seq` — what the
        instance activity reads (AD-30)."""
        ...

    def first_queued(self, run_id: UUID) -> StepRun | None:
        """The lowest-`seq` row of this Run in `queued`, or `None` — what the walker runs."""
        ...


@runtime_checkable
class AttemptRepository(Protocol):
    """The attempts at a row. `mark_started` and `mark_finished` are separate on purpose."""

    def add(self, attempt: Attempt) -> None:
        """Store an attempt that does not exist yet."""
        ...

    def get(self, attempt_id: UUID) -> Attempt | None:
        """The Attempt with this id, or `None` — direct lookup for the log endpoint."""
        ...

    def mark_logs_removed(self, run_id: UUID, at: datetime) -> None:
        """Set `log_removed_at = at` on every attempt of the Run whose value is null."""
        ...

    def get_latest(self, step_run_id: UUID) -> Attempt | None:
        """The highest-`n` attempt at this row, or `None` if it has never run."""
        ...

    def get_latest_agent(self, step_run_id: UUID) -> Attempt | None:
        """The highest-`n` `agent` attempt at this row, or `None` if it has none (AD-21)."""
        ...

    def latest_for_run(self, run_id: UUID) -> Attempt | None:
        """The most recently started `agent` Attempt for this Run across all rows, or `None`.

        Used by `signal_run` to check reply_available: whether the run's harness supports
        resume and whether the last attempt recorded a session_id (AD-10, story 3-3). A
        consult's or an Operator session's attempt is never the one resumed (AD-21).
        """
        ...

    def list_for_row(self, step_run_id: UUID) -> list[Attempt]:
        """Every attempt at this row, ordered by `n`."""
        ...

    def mark_started(self, attempt: Attempt) -> None:
        """Write the start half: `started_at`, `start_sha`, `frozen_test_files`, `pgid`,
        `log_path` (the file a harness streams into, named before it starts).

        Takes the whole updated entity rather than a keyword per column: AD-8 requires this
        half to commit in its own unit of work before the harness is awaited, and passing
        the columns separately would exceed ruff's `PLR0913` while making this repository
        the only one that is not entity-in, entity-out.
        """
        ...

    def mark_finished(self, attempt: Attempt) -> None:
        """Write the finish half: `ended_at`, `end_sha`, `exit_code`, `session_id`, the
        usage columns, `log_path`, `output_ref` and `status`. Entity in, for the same
        reason `mark_started` takes one."""
        ...

    def update(self, attempt: Attempt) -> None:
        """Replace the stored attempt with this one, matched on its id."""
        ...

    def list_open_sessions(self) -> list[Attempt]:
        """Every `session` attempt with no `ended_at`, oldest first: the turns a restart
        re-enqueues or recovers (AD-23)."""
        ...

    def list_open(self) -> list[Attempt]:
        """Every attempt with no `ended_at`, any role, oldest `started_at` first, unstarted
        last."""
        ...


@runtime_checkable
class GateRecordRepository(Protocol):
    """The gate record of a Run: append and read, and nothing else (AD-8)."""

    def add(self, record: GateRecord) -> None:
        """Append one record. Nothing updates or deletes one."""
        ...

    def list_for_run(self, run_id: UUID) -> list[GateRecord]:
        """Every record of this Run, oldest first, `id` breaking a tie on `at`."""
        ...


@runtime_checkable
class ChatThreadRepository(Protocol):
    """Stored stop threads (AD-25). A write reads its row through `get_for_update` first,
    after the Run's lock when it takes both."""

    def add(self, thread: ChatThread) -> bool:
        """Store a new thread; `False`, storing nothing, when its stop or `ref` is taken."""
        ...

    def get(self, thread_id: UUID) -> ChatThread | None:
        """The thread with this id, or `None`."""
        ...

    def get_for_update(self, thread_id: UUID) -> ChatThread | None:
        """The thread with this id under a row lock, or `None`."""
        ...

    def get_by_stop(self, run_id: UUID, park_seq: int) -> ChatThread | None:
        """The thread of this Run's stop `park_seq`, or `None`."""
        ...

    def list_open_for_project(self, project_id: UUID) -> list[ChatThread]:
        """Every `open` thread on this Project's Runs, oldest first."""
        ...

    def list_by_state(self, state: ChatThreadState) -> list[ChatThread]:
        """Every thread in `state`, oldest first."""
        ...

    def list_notices_due(self, project_id: UUID) -> list[ChatThread]:
        """Every thread on this Project's Runs whose closing notice is `due`, oldest
        `closed_at` first (story 4-2)."""
        ...

    def list_notices_in(self, state: NoticeState) -> list[ChatThread]:
        """Every thread, across Projects, with either notice field at `state`, oldest first."""
        ...

    def list_watched(
        self,
        project_id: UUID,
        provider: ChatProvider,
        channel_id: str,
        closed_since: datetime,
        limit: int,
    ) -> list[ChatThread]:
        """At most `limit` `closed` threads on this Project's Runs and this channel whose
        closing notice is `posted`, with no mention notice, closed at or after
        `closed_since`; newest `closed_at` first."""
        ...

    def update(self, thread: ChatThread) -> None:
        """Replace the stored thread with this one, matched on its id."""
        ...


@runtime_checkable
class ChatNoticeRepository(Protocol):
    """Claims on posting `senior_accept` records to a Project's channel (AD-25)."""

    def add(self, notice: ChatNotice) -> bool:
        """Claim the record; `False`, storing nothing, when it is already claimed."""
        ...

    def unposted_accepts(self, project_id: UUID, since: datetime) -> list[GateRecord]:
        """Every `senior_accept` on this Project's Runs at or after `since` with no claim,
        oldest first, whatever the Run's status."""
        ...

    def set_error(self, gate_record_id: UUID, error: str) -> None:
        """Keep why the claimed record's post failed."""
        ...

    def add_build(self, notice: ChatBuildNotice) -> bool:
        """Claim a build Run's `Build started` post; `False`, storing nothing, when it is
        already claimed."""
        ...

    def unposted_builds(self, project_id: UUID, since: datetime) -> list[Run]:
        """Every initiative Run of this Project that started at or after `since`, is still
        `queued`, `running` or `needs_you`, and has no build claim, oldest start first.
        Which of them is the initiative's build is the caller's to decide."""
        ...

    def set_build_error(self, run_id: UUID, error: str) -> None:
        """Keep why the claimed build post failed."""
        ...
