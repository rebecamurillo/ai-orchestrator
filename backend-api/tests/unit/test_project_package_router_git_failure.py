"""`PUT /projects/{id}/package` and the `install_package` tool when git fails (issue 31)."""

from __future__ import annotations

import pytest

from orchestrator.application import findings
from orchestrator.application.git_failure import AUTH_HINT
from orchestrator.domain.ports.git import GitError
from orchestrator.infrastructure.mcp.client import ApiRefusal, InProcessApi
from orchestrator.infrastructure.mcp.package_tools import package_tools
from tests.unit.application.package_world import URL, World
from tests.unit.fakes.git import FakeGit
from tests.unit.test_project_package_router import PROBLEM, Harness, put

HTTP_BAD_GATEWAY = 502

REFUSED = GitError(
    command="git ls-remote",
    exit_code=128,
    output="fatal: Authentication failed for 'https://***@github.com/org/hub.git/'",
)


def refused_world() -> World:
    world = World()
    world.git = FakeGit(ls_remote=[REFUSED])
    return world


async def test_a_refused_token_is_a_502_naming_the_error_the_url_and_the_fix(
    env: dict[str, str],
) -> None:
    api = Harness(env, refused_world())

    response = await put(api)

    assert response.status_code == HTTP_BAD_GATEWAY
    assert response.headers["content-type"].startswith(PROBLEM)
    body = response.json()
    code = findings.REFUSAL_GIT_REMOTE_FAILED
    assert (body["title"], body["code"], body["guide"]) == (
        "git remote failed",
        code,
        findings.guide_id(code),
    )
    assert body["instance"] == api.url
    assert URL in body["detail"]
    assert REFUSED.output in body["detail"]
    assert AUTH_HINT in body["detail"]
    assert api.world.stored() == []


async def test_the_install_package_tool_hands_the_same_refusal_to_the_agent(
    env: dict[str, str],
) -> None:
    api = Harness(env, refused_world())
    tool = {t.__name__: t for t in package_tools(InProcessApi(api.app, lambda: api.token))}[
        "install_package"
    ]

    with pytest.raises(ApiRefusal) as caught:
        await tool(project_id=str(api.world.project.id), body=api.body())  # type: ignore[operator]

    assert caught.value.status == HTTP_BAD_GATEWAY
    assert caught.value.body["code"] == findings.REFUSAL_GIT_REMOTE_FAILED
    assert URL in caught.value.body["detail"]
    assert AUTH_HINT in caught.value.body["detail"]
