"""`GET /api/v1/initiatives/{id}/history` (SPEC CAP-5, ARCH-7): an initiative's gate-record
lines across all its runs, newest first, cursor-paged."""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query

from orchestrator.api.errors import (
    HTTP_UNPROCESSABLE_CONTENT,
    PROBLEM_MEDIA_TYPE,
    PROBLEM_SCHEMA_REF,
    ProblemDetail,
)
from orchestrator.api.providers_initiatives import initiative_read_ports
from orchestrator.api.routers.history import MAX_LIMIT
from orchestrator.api.schemas.initiative_history import InitiativeHistoryOut
from orchestrator.application.use_cases.history import DEFAULT_LIMIT
from orchestrator.application.use_cases.initiative_history import initiative_history
from orchestrator.application.use_cases.initiative_views import InitiativeReadPorts

router = APIRouter(tags=["initiatives"])

HTTP_NOT_FOUND = 404

Ports = Annotated[InitiativeReadPorts, Depends(initiative_read_ports)]


def _refusal(description: str) -> dict[str, object]:
    return {
        "model": ProblemDetail,
        "description": description,
        "content": {PROBLEM_MEDIA_TYPE: {"schema": PROBLEM_SCHEMA_REF}},
    }


REFUSALS: dict[int | str, dict[str, object]] = {
    HTTP_NOT_FOUND: _refusal("No initiative has that id."),
    HTTP_UNPROCESSABLE_CONTENT: _refusal(
        "The id is not valid, `cursor` is not one this endpoint issued, or `limit` is "
        "outside its bounds."
    ),
}


@router.get(
    "/initiatives/{initiative_id}/history",
    response_model=InitiativeHistoryOut,
    summary="Read an initiative's history",
    responses=REFUSALS,
)
def read_initiative_history(
    initiative_id: UUID,
    ports: Ports,
    cursor: Annotated[str | None, Query()] = None,
    limit: Annotated[int, Query(ge=1, le=MAX_LIMIT)] = DEFAULT_LIMIT,
) -> InitiativeHistoryOut:
    """One page of gate-record lines. Writes nothing; derives no status (AD-8)."""
    return InitiativeHistoryOut.of(
        initiative_history(ports, initiative_id, cursor=cursor, limit=limit)
    )
