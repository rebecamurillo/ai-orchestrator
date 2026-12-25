"""`initiative_history` (SPEC CAP-5, ARCH-7): every gate-record line of every run of an
initiative, newest first, cursor-paged, with the count of all of them.

Reads the initiative, its runs and each run's gate record — never steps, attempts, git or a
workspace: the workspace map polls this read. Writes nothing; derives no status (AD-8).
"""

from __future__ import annotations

from base64 import urlsafe_b64encode
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from orchestrator.application.use_cases import history
from orchestrator.application.use_cases.initiative_facts import shown_indices, shown_number
from orchestrator.application.use_cases.initiative_views import InitiativeReadPorts
from orchestrator.domain.entities.gate_record import GateRecord
from orchestrator.domain.errors import Invalid, NotFound
from orchestrator.domain.ports.history import HistoryCursor


@dataclass(frozen=True)
class HistoryLine:
    """One gate-record line, with the run, round and shown workflow it belongs to."""

    record: GateRecord
    run_id: UUID
    round: int
    workflow: int
    workflow_name: str


@dataclass(frozen=True)
class InitiativeHistoryPage:
    items: list[HistoryLine]
    next_cursor: str | None
    total: int


def _key(line: HistoryLine) -> tuple[datetime, UUID]:
    return (line.record.at, line.record.id)


def history_page(
    lines: Sequence[HistoryLine], *, after: HistoryCursor | None, limit: int
) -> InitiativeHistoryPage:
    """The window of `lines` strictly older than `after`, newest first.

    `next_cursor` is set only when lines remain past the window: `total` is known, so no
    empty trailing page is ever needed (unlike `GET /steps`).
    """
    ordered = sorted(lines, key=_key, reverse=True)
    if after is not None:
        bound = (after.started_at, after.attempt_id)
        ordered = [line for line in ordered if _key(line) < bound]
    window = ordered[:limit]
    more = len(ordered) > limit
    last = window[-1].record if more else None
    return InitiativeHistoryPage(
        items=window,
        next_cursor=None if last is None else encode_cursor(last.at, last.id),
        total=len(lines),
    )


def encode_cursor(at: datetime, id: UUID) -> str:
    """The byte-for-byte format `history.encode_cursor` issues, over `(at, id)`."""
    return urlsafe_b64encode(f"{at.isoformat()}|{id}".encode()).decode()


def decode_cursor(cursor: str | None) -> HistoryCursor | None:
    """`history.decode_cursor`, also refusing a timestamp with no UTC offset.

    A naive timestamp compared to a stored aware `at` raises `TypeError` — a 500 for a
    cursor this endpoint never issued.
    """
    after = history.decode_cursor(cursor)
    if after is not None and after.started_at.tzinfo is None:
        raise Invalid(f"cursor is not one this endpoint issued: {cursor!r}")
    return after


def initiative_history(
    ports: InitiativeReadPorts, initiative_id: UUID, *, cursor: str | None, limit: int
) -> InitiativeHistoryPage:
    if ports.records is None:
        raise RuntimeError("initiative history needs the gate-record port; none was wired")
    initiative = ports.initiatives.get(initiative_id)
    if initiative is None:
        raise NotFound(f"no initiative {initiative_id}")
    after = decode_cursor(cursor)
    sequence = initiative.sequence
    indices = shown_indices(sequence)
    lines: list[HistoryLine] = []
    for run in ports.initiative_runs.list_for_initiative(initiative_id):
        number = shown_number(sequence, run.initiative_position)
        name = sequence.workflows[indices[number - 1]].workflow
        lines.extend(
            HistoryLine(record, run.id, run.initiative_round or 1, number, name)
            for record in ports.records.list_for_run(run.id)
        )
    return history_page(lines, after=after, limit=limit)
