"""`run_preflight`'s `what will run` line names each plan-required field the request did not carry
or that did not resolve (issue #119, 2026-12-29): the line stays `skip`, `plan_error` stays null."""

from __future__ import annotations

import pytest

from orchestrator.application.preflight.model import (
    CHECK_WHAT_WILL_RUN,
    PreflightRequest,
    PreflightResult,
)
from orchestrator.application.use_cases.preflight import run_preflight
from orchestrator.domain.ids import new_id
from tests.unit.application.templates import plan_fixtures as fixtures
from tests.unit.application.test_preflight_use_case import epic_request, line, ports
from tests.unit.fakes.git import FakeGit


def assert_skips_naming(result: PreflightResult, expected_text: str) -> None:
    what = line(result, CHECK_WHAT_WILL_RUN)
    assert what.status == "skip"
    assert what.text == expected_text
    assert result.plan_error is None
    assert result.rows is None
    assert result.start_allowed is False


@pytest.mark.parametrize(
    ("overrides", "expected_text"),
    [
        ({"template_name": None}, "missing: template_name"),
        ({"template_version": None}, "missing: template_version"),
        ({"project_id": None}, "missing: project_id"),
        ({"repository_id": None}, "missing: repository_id"),
        ({"base_branch": None}, "missing: base_branch"),
    ],
    ids=["template_name", "template_version", "project_id", "repository_id", "base_branch"],
)
def test_what_will_run_names_the_one_field_the_request_left_out(
    overrides: dict[str, object], expected_text: str
) -> None:
    result = run_preflight(ports(git=fixtures.epic_git()), epic_request(**overrides))

    assert_skips_naming(result, expected_text)


def test_what_will_run_names_an_unknown_project_id_as_missing() -> None:
    result = run_preflight(ports(git=fixtures.epic_git()), epic_request(project_id=new_id()))

    assert_skips_naming(result, "missing: project_id")


def test_what_will_run_names_an_unknown_repository_id_as_missing() -> None:
    result = run_preflight(ports(git=fixtures.epic_git()), epic_request(repository_id=new_id()))

    assert_skips_naming(result, "missing: repository_id")


def test_what_will_run_lists_several_missing_fields_in_the_fixed_order() -> None:
    req = epic_request(base_branch=None, template_version=None, repository_id=None)

    result = run_preflight(ports(git=fixtures.epic_git()), req)

    assert_skips_naming(result, "missing: template_version, repository_id, base_branch")


def test_what_will_run_lists_all_five_fields_for_an_empty_request() -> None:
    result = run_preflight(ports(git=FakeGit()), PreflightRequest())

    assert_skips_naming(
        result,
        "missing: template_name, template_version, project_id, repository_id, base_branch",
    )
