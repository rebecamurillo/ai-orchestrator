"""`GET /overview`: everything Garden draws for this instance, in one read (SPEC CAP-2).

The handler is named `read_overview` on purpose: its operationId,
`read_overview_api_v1_overview_get`, is the one `READ_TOKEN_OPERATIONS` lets the read token call.
"""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends

from orchestrator.api.providers_overview import instance_name, overview_ports
from orchestrator.api.schemas.overview import OverviewOut
from orchestrator.application.use_cases import overview
from orchestrator.application.use_cases.overview import OverviewPorts

router = APIRouter(tags=["overview"])


@router.get("/overview", response_model=OverviewOut, summary="Read the instance overview")
def read_overview(
    ports: Annotated[OverviewPorts, Depends(overview_ports)],
    name: Annotated[str, Depends(instance_name)],
) -> OverviewOut:
    return OverviewOut.of(overview.read_overview(ports, name))
