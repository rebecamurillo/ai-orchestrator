"""A package install against a remote git cannot read answers a described 502 (issue 31),
through the real `Git` adapter on the running stack."""

from __future__ import annotations

from uuid import uuid4

import httpx

from tests.e2e.test_project_package import api, install, new_project  # noqa: F401
from tests.e2e.test_run_creation import create_repository

HTTP_BAD_GATEWAY = 502


def test_an_unreadable_remote_is_a_502_naming_the_url_and_the_fix(api: httpx.Client) -> None:  # noqa: F811
    project_id = str(new_project(api)["id"])
    url = f"file:///nonexistent/{uuid4()}.git"
    repository_id = create_repository(api, project_id, url)

    response = install(api, project_id, repository_id)

    assert response.status_code == HTTP_BAD_GATEWAY, response.text
    assert response.headers["content-type"].startswith("application/problem+json")
    body = response.json()
    assert body["code"] == "refusal-git-remote-failed"
    assert body["guide"] == "errors/refusal-git-remote-failed"
    assert url in body["detail"]
    assert "check the repository URL" in body["detail"]
