"""Pre-flight's `what will run` line names the plan-required fields a request left out
(issue #119, 2026-12-29), against the real stack: the line stays `skip`, never a 422.

The unit suite pins every field and the order over fakes
(`tests/unit/application/test_preflight_missing_fields.py`); this module proves the text
reaches the API response. The template name is never resolved — no version is sent — so it
names no shipped template. It creates nothing and cleans up nothing.
"""

from __future__ import annotations

from typing import Any

import httpx

HTTP_OK = 200
PREFLIGHT = "/api/v1/runs/preflight"
WHAT_WILL_RUN = "what will run"
ALL_FIVE = "missing: template_name, template_version, project_id, repository_id, base_branch"


def what_will_run(body: dict[str, Any]) -> dict[str, Any]:
    lines: list[dict[str, Any]] = [line for line in body["lines"] if line["check"] == WHAT_WILL_RUN]
    [line] = lines
    return line


def test_a_template_without_its_version_is_named_on_what_will_run(
    authenticated: httpx.Client,
) -> None:
    response = authenticated.post(
        PREFLIGHT, json={"template_name": "issue-119-unresolved", "base_branch": "main"}
    )

    assert response.status_code == HTTP_OK, response.text
    body = response.json()
    line = what_will_run(body)
    assert line["status"] == "skip", line
    assert line["text"] == "missing: template_version, project_id, repository_id", line
    assert body["plan_error"] is None, body
    assert body["rows"] is None, body
    assert body["start_allowed"] is False, body


def test_an_empty_preflight_names_all_five_fields(authenticated: httpx.Client) -> None:
    response = authenticated.get(PREFLIGHT)

    assert response.status_code == HTTP_OK, response.text
    body = response.json()
    line = what_will_run(body)
    assert line["status"] == "skip", line
    assert line["text"] == ALL_FIVE, line
    assert body["plan_error"] is None, body
    assert body["start_allowed"] is False, body
