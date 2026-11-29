"""`POST /initiatives`, `POST /initiatives/{id}/reopen` and the `create_initiative` tool when git
fails (issue 37): the package route's answer, through the one handler."""

from __future__ import annotations

import pytest

from orchestrator.application import findings
from orchestrator.application.git_failure import AUTH_HINT
from orchestrator.domain.ports.git import GitError
from orchestrator.infrastructure.mcp.client import ApiRefusal, InProcessApi
from orchestrator.infrastructure.mcp.initiative_tools import initiative_tools
from tests.unit.application.initiative_transition_world import TransitionWorld
from tests.unit.fakes.remote_branches import FakeRemoteGit
from tests.unit.test_initiative_actions_router import LIST, PROBLEM, Harness
from tests.unit.test_initiative_reopen_router import ReopenHarness

HTTP_BAD_GATEWAY = 502

REFUSED = GitError(
    command="git ls-remote",
    exit_code=128,
    output="fatal: Authentication failed for 'https://***@github.com/org/hub.git/'",
)


def refused(harness: Harness) -> None:
    harness.world.git = FakeRemoteGit(ls_remote=[REFUSED])


def check_problem(body: dict[str, str], url: str, instance: str) -> None:
    code = findings.REFUSAL_GIT_REMOTE_FAILED
    assert (body["title"], body["code"], body["guide"]) == (
        "git remote failed",
        code,
        findings.guide_id(code),
    )
    assert body["instance"] == instance
    assert url in body["detail"]
    assert REFUSED.output in body["detail"]
    assert AUTH_HINT in body["detail"]


def test_create_and_reopen_declare_the_502_as_a_problem_and_the_others_do_not() -> None:
    from fastapi import FastAPI  # noqa: PLC0415

    from orchestrator.api.initiative_routes import install_initiative_routes  # noqa: PLC0415

    app = FastAPI()
    install_initiative_routes(app)
    paths = app.openapi()["paths"]

    for path in ("/api/v1/initiatives", "/api/v1/initiatives/{initiative_id}/reopen"):
        response = paths[path]["post"]["responses"][str(HTTP_BAD_GATEWAY)]
        assert PROBLEM in response["content"]
    for path in ("cancel", "start-next"):
        operation = paths[f"/api/v1/initiatives/{{initiative_id}}/{path}"]["post"]
        assert str(HTTP_BAD_GATEWAY) not in operation["responses"]


async def test_a_create_against_a_refusing_remote_is_a_502_and_stores_nothing(
    env: dict[str, str],
) -> None:
    harness = Harness(env)
    refused(harness)

    async with harness.client() as client:
        response = await client.post(LIST, json=harness.body())

    assert response.status_code == HTTP_BAD_GATEWAY
    assert response.headers["content-type"].startswith(PROBLEM)
    check_problem(response.json(), harness.world.hub.url, LIST)
    assert harness.world.initiatives.initiatives == {}
    assert harness.world.runs.runs == {}


async def test_the_create_initiative_tool_hands_the_same_refusal_to_the_agent(
    env: dict[str, str],
) -> None:
    harness = Harness(env)
    refused(harness)
    tool = {
        t.__name__: t for t in initiative_tools(InProcessApi(harness.app, lambda: harness.token))
    }["create_initiative"]

    with pytest.raises(ApiRefusal) as caught:
        await tool(body=harness.body())

    assert caught.value.status == HTTP_BAD_GATEWAY
    check_problem(caught.value.body, harness.world.hub.url, LIST)


async def test_a_reopen_against_a_refusing_remote_is_a_502_and_cancels_nothing(
    env: dict[str, str],
) -> None:
    harness = ReopenHarness(env)
    world: TransitionWorld = harness.world  # type: ignore[assignment]
    world.remote.refs = None
    world.remote._scripts["ls_remote"] = [REFUSED]
    live = world.ended_run(0, status="needs_you", park_kind="conversation")
    url = f"{LIST}/{world.initiative_row.id}/reopen"

    async with harness.client() as client:
        response = await client.post(url, json={"step": "tech", "reason": "why"})

    assert response.status_code == HTTP_BAD_GATEWAY
    assert response.headers["content-type"].startswith(PROBLEM)
    check_problem(response.json(), world.hub.url, url)
    assert world.runs.runs[live.id].status == "needs_you"
    assert len(world.runs.runs) == 1
