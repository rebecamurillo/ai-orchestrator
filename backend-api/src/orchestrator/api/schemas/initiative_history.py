"""The initiative history read (ARCH-7): gate-record lines across an initiative's runs."""

from __future__ import annotations

from uuid import UUID

from pydantic import BaseModel

from orchestrator.api.schemas.run_detail_parts import GateRecordOut
from orchestrator.application.use_cases.initiative_history import (
    HistoryLine,
    InitiativeHistoryPage,
)


class InitiativeHistoryItemOut(GateRecordOut):
    run_id: UUID
    round: int
    #: The shown workflow number, as `DetailRunOut.workflow` reads it.
    workflow: int
    workflow_name: str

    @classmethod
    def of_line(cls, line: HistoryLine) -> InitiativeHistoryItemOut:
        # Through `GateRecordOut.of`, so `payload` stays unexposed beyond `mode`.
        return cls(
            **GateRecordOut.of(line.record).model_dump(),
            run_id=line.run_id,
            round=line.round,
            workflow=line.workflow,
            workflow_name=line.workflow_name,
        )


class InitiativeHistoryOut(BaseModel):
    items: list[InitiativeHistoryItemOut]
    next_cursor: str | None
    #: Every line of every run of the initiative, across all pages.
    total: int

    @classmethod
    def of(cls, page: InitiativeHistoryPage) -> InitiativeHistoryOut:
        return cls(
            items=[InitiativeHistoryItemOut.of_line(line) for line in page.items],
            next_cursor=page.next_cursor,
            total=page.total,
        )
