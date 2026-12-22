"""The routes AD-1 puts behind the one bearer dependency, mounted outside `main.py`.

`main.py` keeps its size under the source-limits gate, so a story that adds a router adds it
to `install_*_routes` here, never to `main.py`. The bearer check and its declared 401 and 403 come
from `mount_protected` and nowhere else (AD-4).
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, FastAPI

from orchestrator.api import initiative_routes
from orchestrator.api.deps import require_bearer
from orchestrator.api.errors import PROTECTED_RESPONSES
from orchestrator.api.query_guard import refuse_unknown_query
from orchestrator.api.routers import (
    metrics,
    metrics_catalogue,
    overview,
    run_analyses,
    run_analysis,
    run_files_by_epic,
    run_findings,
    run_gateway_reads,
    run_label,
    run_metrics,
    run_step_drawer,
)

API_PREFIX = "/api/v1"


def mount_protected(app: FastAPI, router: APIRouter) -> None:
    """One feature router, on the versioned prefix, behind the one bearer dependency (AD-4)."""
    app.include_router(
        router,
        prefix=API_PREFIX,
        dependencies=[Depends(require_bearer), Depends(refuse_unknown_query)],
        responses=PROTECTED_RESPONSES,
    )


def install_metrics_routes(app: FastAPI) -> None:
    mount_protected(app, metrics_catalogue.router)
    mount_protected(app, metrics.router)
    mount_protected(app, run_label.router)
    mount_protected(app, run_metrics.router)
    mount_protected(app, run_analyses.router)
    mount_protected(app, run_analysis.router)
    mount_protected(app, run_findings.router)
    mount_protected(app, run_gateway_reads.router)
    mount_protected(app, overview.router)
    install_run_page_routes(app)
    initiative_routes.install_initiative_routes(app)


def install_run_page_routes(app: FastAPI) -> None:
    mount_protected(app, run_step_drawer.router)
    mount_protected(app, run_files_by_epic.router)
