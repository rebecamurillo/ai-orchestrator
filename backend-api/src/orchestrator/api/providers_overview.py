"""The ports the overview reads through (SPEC CAP-2), in a module of its own because
`api/providers.py` is at its line cap. Reads only; no git port is needed."""

from __future__ import annotations

from collections.abc import Iterator

from fastapi import Request

from orchestrator.api.providers_base import SESSION_FACTORY, SETTINGS, from_state
from orchestrator.api.providers_metrics import build_metrics_query_ports
from orchestrator.application.use_cases.overview import OverviewPorts
from orchestrator.infrastructure.clock import SystemClock
from orchestrator.infrastructure.db import (
    SQLAlchemyAttemptRepository,
    SQLAlchemyGateRecordRepository,
    SQLAlchemyInitiativeRepository,
    SQLAlchemyProjectRepository,
    SQLAlchemyRunRepository,
    SQLAlchemyStepRunRepository,
    SQLAlchemyTrajectoryRepository,
    SQLAlchemyUnitOfWork,
)
from orchestrator.infrastructure.workspace.fs import FsWorkspace


def overview_ports(request: Request) -> Iterator[OverviewPorts]:
    with SQLAlchemyUnitOfWork(from_state(request, SESSION_FACTORY)) as uow:
        session = uow.session
        runs = SQLAlchemyRunRepository(session)
        yield OverviewPorts(
            projects=SQLAlchemyProjectRepository(session),
            initiatives=SQLAlchemyInitiativeRepository(session),
            runs=runs,
            initiative_runs=runs,
            steps=SQLAlchemyStepRunRepository(session),
            attempts=SQLAlchemyAttemptRepository(session),
            records=SQLAlchemyGateRecordRepository(session),
            trajectories=SQLAlchemyTrajectoryRepository(session),
            workspace=FsWorkspace,
            clock=SystemClock(),
            metrics=build_metrics_query_ports(uow),
        )


def instance_name(request: Request) -> str:
    """`ORCHESTRATOR_INSTANCE_NAME`, as the settings read it; blank when unset."""
    name: str = from_state(request, SETTINGS).orchestrator_instance_name
    return name
