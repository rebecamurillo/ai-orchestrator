"""A read under `/api/v1` refuses a query parameter its route does not declare (issue #72).

FastAPI ignores undeclared query parameters. On a list that is dangerous: a client that
filtered `GET /runs?label=…` received every Run, trusted it, and cancelled other projects'
Runs. A filter the route does not support must fail closed, never widen the result set.

The accepted names are read off the matched route's own dependency tree — the same
declarations the OpenAPI document publishes — so a route never lists them by hand.
Only GET is guarded.
"""

from __future__ import annotations

from fastapi import Request
from fastapi.dependencies.models import Dependant
from fastapi.routing import APIRoute

from orchestrator.api.errors import HTTP_UNPROCESSABLE_CONTENT, Problem, ProblemError

UNKNOWN_REASON = "unknown query parameter"


def _accepted(route: APIRoute) -> frozenset[str]:
    names: set[str] = set()
    pending: list[Dependant] = [route.dependant]
    while pending:
        dependant = pending.pop()
        names.update(field.alias for field in dependant.query_params)
        pending.extend(dependant.dependencies)
    return frozenset(names)


def _detail(unknown: list[str], accepted: frozenset[str]) -> str:
    named = ", ".join(f"`{name}`" for name in unknown)
    if not accepted:
        return f"{named}: this operation accepts no query parameters."
    allowed = ", ".join(f"`{name}`" for name in sorted(accepted))
    return f"{named}: not a query parameter of this operation; it accepts {allowed}."


def refuse_unknown_query(request: Request) -> None:
    """A dependency of every versioned router; raises 422 on an undeclared GET parameter."""
    route = request.scope.get("route")
    if request.method != "GET" or not isinstance(route, APIRoute):
        return
    accepted = _accepted(route)
    unknown = sorted({name for name in request.query_params if name not in accepted})
    if unknown:
        raise Problem(
            status=HTTP_UNPROCESSABLE_CONTENT,
            title=UNKNOWN_REASON,
            detail=_detail(unknown, accepted),
            errors=[ProblemError(path=f"query.{name}", reason=UNKNOWN_REASON) for name in unknown],
        )
