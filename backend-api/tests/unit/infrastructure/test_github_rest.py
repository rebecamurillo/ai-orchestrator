"""`infrastructure/github/rest.py` over a fake `httpx` transport (issue workflows, 2026-12-25).

No test reaches GitHub: every request is answered by `httpx.MockTransport`.
"""

from __future__ import annotations

import json
from collections.abc import Callable

import httpx
import pytest
from structlog.testing import capture_logs

from orchestrator.domain.ports.github import GitHub, GitHubError, LabelEvent
from orchestrator.infrastructure.github import GitHubRest
from orchestrator.infrastructure.github.rest import PER_PAGE

TOKEN = "tok-test-value"
Handler = Callable[[httpx.Request], httpx.Response]


def adapter(handler: Handler) -> GitHubRest:
    return GitHubRest(TOKEN, transport=httpx.MockTransport(handler))


def recording(answer: object, status: int = 200) -> tuple[GitHubRest, list[httpx.Request]]:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(status, json=answer)

    return adapter(handler), seen


def test_it_satisfies_the_port_and_hides_the_token() -> None:
    github, _ = recording({})

    assert isinstance(github, GitHub)
    assert TOKEN not in repr(github)


def test_an_issue_is_read_with_the_token_and_the_api_headers() -> None:
    github, seen = recording(
        {
            "number": 12,
            "title": "T",
            "state": "open",
            "labels": [{"name": "issue-bugfix"}],
            "user": {"login": "reporter"},
            "html_url": "https://github.com/o/r/issues/12",
            "created_at": "c",
            "updated_at": "u",
            "body": None,
        }
    )

    issue = github.issue("o", "r", 12)

    assert (issue.number, issue.labels, issue.author, issue.body) == (
        12,
        ("issue-bugfix",),
        "reporter",
        "",
    )
    assert issue.pull_request is False
    (request,) = seen
    assert request.method == "GET"
    assert str(request.url) == "https://api.github.com/repos/o/r/issues/12"
    assert request.headers["Authorization"] == f"Bearer {TOKEN}"
    assert request.headers["Accept"] == "application/vnd.github+json"


def test_a_pull_requests_number_reads_as_one() -> None:
    github, _ = recording({"number": 3, "pull_request": {}, "user": None})

    assert github.issue("o", "r", 3).pull_request is True


def test_comments_are_paged_until_a_short_page() -> None:
    pages = [
        [
            {"user": {"login": f"u{i}"}, "author_association": "MEMBER", "body": "b"}
            for i in range(PER_PAGE)
        ],
        [{"user": {"login": "last"}, "body": "x"}],
    ]
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(200, json=pages[len(seen) - 1])

    comments = adapter(handler).issue_comments("o", "r", 12)

    assert len(comments) == PER_PAGE + 1
    assert comments[-1].association == "NONE"
    assert [r.url.params["page"] for r in seen] == ["1", "2"]
    assert seen[0].url.params["per_page"] == "100"


PULL = {
    "number": 40,
    "html_url": "https://github.com/o/r/pull/40",
    "state": "open",
    "merged_at": None,
    "head": {"sha": "abc"},
    "base": {"ref": "main"},
}


def test_pulls_are_filtered_by_owner_head_and_state() -> None:
    github, seen = recording([PULL])

    (pr,) = github.pulls("o", "r", "fix/x", "open")

    assert (pr.number, pr.head_sha, pr.base, pr.merged) == (40, "abc", "main", False)
    assert seen[0].url.params["head"] == "o:fix/x"
    assert seen[0].url.params["state"] == "open"


def test_a_pull_request_is_created_and_updated_with_its_text() -> None:
    github, seen = recording({**PULL, "merged_at": "2026-12-25T00:00:00Z"})

    created = github.create_pull("o", "r", head="fix/x", base="main", title="T", body="B")
    github.update_pull("o", "r", 40, title="T2", body="B2")

    assert created.merged is True
    assert seen[0].method == "POST"
    assert json.loads(seen[0].content) == {
        "head": "fix/x",
        "base": "main",
        "title": "T",
        "body": "B",
    }
    assert seen[1].method == "PATCH"
    assert seen[1].url.path == "/repos/o/r/pulls/40"


def test_checks_and_statuses_are_read_from_their_envelopes() -> None:
    def handler(request: httpx.Request) -> httpx.Response:
        if request.url.path.endswith("/check-runs"):
            assert request.url.params["filter"] == "latest"
            runs = [
                {"name": "unit", "status": "completed", "conclusion": "success", "details_url": "d"}
            ]
            return httpx.Response(200, json={"total_count": 1, "check_runs": runs})
        statuses = [{"context": "ci", "state": "pending", "target_url": "t"}]
        return httpx.Response(200, json={"state": "pending", "statuses": statuses})

    github = adapter(handler)
    (run,) = github.check_runs("o", "r", "abc")
    (status,) = github.statuses("o", "r", "abc")

    assert (run.name, run.conclusion, run.url) == ("unit", "success", "d")
    assert (status.context, status.state, status.url) == ("ci", "pending", "t")


def test_a_pending_check_run_has_no_conclusion() -> None:
    github, _ = recording({"check_runs": [{"name": "e2e", "status": "queued", "conclusion": None}]})

    assert github.check_runs("o", "r", "abc")[0].conclusion is None


def test_a_merge_passes_the_sha_and_the_method_and_answers_the_merge_sha() -> None:
    github, seen = recording({"sha": "m1", "merged": True})

    assert github.merge_pull("o", "r", 40, sha="abc", method="squash") == "m1"
    assert seen[0].method == "PUT"
    assert json.loads(seen[0].content) == {"sha": "abc", "merge_method": "squash"}


def test_a_branch_is_deleted_by_its_ref() -> None:
    seen: list[httpx.Request] = []

    def handler(request: httpx.Request) -> httpx.Response:
        seen.append(request)
        return httpx.Response(204)

    adapter(handler).delete_branch("o", "r", "fix/issue 12")

    assert seen[0].method == "DELETE"
    assert seen[0].url.raw_path == b"/repos/o/r/git/refs/heads/fix/issue%2012"


def test_a_refusal_carries_githubs_message_and_errors_without_the_token() -> None:
    answer = {
        "message": "Validation Failed",
        "errors": [{"message": "No commits between main and fix/x"}, {"code": "invalid"}, "raw"],
    }
    github, _ = recording(answer, status=422)

    with capture_logs() as logs, pytest.raises(GitHubError) as raised:
        github.create_pull("o", "r", head="fix/x", base="main", title="T", body="B")

    error = raised.value
    assert error.status == httpx.codes.UNPROCESSABLE_ENTITY
    assert error.message == "Validation Failed; No commits between main and fix/x; invalid; raw"
    assert error.exchange == f"POST /repos/o/r/pulls → 422: {error.message}"
    assert error.unreadable is False
    assert TOKEN not in repr(logs) + str(error) + error.exchange
    assert logs[0]["event"] == "github_call_failed"


@pytest.mark.parametrize(
    ("response", "message"),
    [
        (httpx.Response(502, text="<html>bad gateway</html>"), "Bad Gateway"),
        (httpx.Response(404, json=["not", "a", "dict"]), "Not Found"),
        (httpx.Response(403, json={}), "Forbidden"),
    ],
)
def test_an_answer_without_a_message_uses_the_reason_phrase(
    response: httpx.Response, message: str
) -> None:
    with pytest.raises(GitHubError) as raised:
        adapter(lambda _request: response).issue("o", "r", 1)

    assert raised.value.message == message


def _timeout(request: httpx.Request) -> httpx.Response:
    raise httpx.ReadTimeout("slow", request=request)


def _read_issue(github: GitHubRest) -> object:
    return github.issue("o", "r", 1)


def _read_checks(github: GitHubRest) -> object:
    return github.check_runs("o", "r", "abc")


UNEXPECTED = "an answer of an unexpected shape"


@pytest.mark.parametrize(
    ("handler", "call", "message"),
    [
        (_timeout, _read_issue, "ReadTimeout: no answer"),
        (lambda _r: httpx.Response(200, text="not json"), _read_issue, "no readable answer"),
        (lambda _r: httpx.Response(200, json={"title": "no number"}), _read_issue, UNEXPECTED),
        (lambda _r: httpx.Response(200, json={"check_runs": "x"}), _read_checks, UNEXPECTED),
    ],
)
def test_no_usable_answer_is_an_error_without_status(
    handler: Handler, call: Callable[[GitHubRest], object], message: str
) -> None:
    with pytest.raises(GitHubError) as raised:
        call(adapter(handler))

    assert raised.value.status is None
    assert raised.value.message == message
    assert raised.value.unreadable is True


@pytest.mark.parametrize(
    ("headers", "limited"),
    [
        ({"retry-after": "60"}, True),
        ({"x-ratelimit-remaining": "0"}, True),
        ({"x-ratelimit-remaining": "12"}, False),
        ({}, False),
    ],
)
def test_a_403_with_rate_limit_signs_is_unreadable(headers: dict[str, str], limited: bool) -> None:
    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(403, headers=headers, json={"message": "limit or forbidden"})

    with pytest.raises(GitHubError) as raised:
        adapter(handler).issue("o", "r", 1)

    assert raised.value.rate_limited is limited
    assert raised.value.unreadable is limited


def test_the_issue_carries_its_authors_association() -> None:
    github, _ = recording({"number": 3, "author_association": "CONTRIBUTOR"})

    assert github.issue("o", "r", 3).association == "CONTRIBUTOR"


def test_check_suites_are_read_with_their_app_and_run_count() -> None:
    suites = [
        {"app": {"slug": "github-actions"}, "status": "queued", "latest_check_runs_count": 0},
        {"app": None, "status": "completed", "latest_check_runs_count": 3},
    ]
    github, seen = recording({"total_count": 2, "check_suites": suites})

    first, second = github.check_suites("o", "r", "abc")

    assert (first.app, first.status, first.runs) == ("github-actions", "queued", 0)
    assert (second.app, second.runs) == ("", 3)
    assert seen[0].url.path == "/repos/o/r/commits/abc/check-suites"


def test_required_checks_come_from_the_branch_rules() -> None:
    rules = [
        {"type": "pull_request", "parameters": {}},
        {
            "type": "required_status_checks",
            "parameters": {
                "required_status_checks": [{"context": "ci/build"}, {"context": "lint"}]
            },
        },
        {
            "type": "required_status_checks",
            "parameters": {"required_status_checks": [{"context": "lint"}]},
        },
    ]
    github, seen = recording(rules)

    assert github.required_checks("o", "r", "release/1") == ("ci/build", "lint")
    assert seen[0].url.path == "/repos/o/r/rules/branches/release/1"


def test_the_last_labelled_event_of_the_label_is_its_time() -> None:
    events = [
        {"event": "labeled", "label": {"name": "issue-bugfix"}, "created_at": "t1"},
        {"event": "commented", "created_at": "t2"},
        {"event": "labeled", "label": {"name": "ui"}, "created_at": "t3"},
        {
            "event": "labeled",
            "label": {"name": "issue-bugfix"},
            "created_at": "t4",
            "actor": {"login": "maint"},
        },
    ]
    github, seen = recording(events)

    assert github.label_applied("o", "r", 7, "issue-bugfix") == LabelEvent("t4", "maint")
    assert github.label_applied("o", "r", 7, "none") is None
    assert seen[0].url.path == "/repos/o/r/issues/7/timeline"


@pytest.mark.parametrize(
    ("edited", "expected"), [("2026-12-25T10:00:00Z", "2026-12-25T10:00:00Z"), (None, None)]
)
def test_the_body_edit_time_is_read_over_graphql(edited: str | None, expected: str | None) -> None:
    github, seen = recording({"data": {"repository": {"issue": {"lastEditedAt": edited}}}})

    assert github.body_edited_at("o", "r", 7) == expected
    assert seen[0].method == "POST"
    assert seen[0].url.path == "/graphql"
    sent = json.loads(seen[0].content)
    assert sent["variables"] == {"o": "o", "r": "r", "n": 7}
    assert "lastEditedAt" in sent["query"]


def test_graphql_errors_are_an_error_without_status() -> None:
    github, _ = recording({"data": None, "errors": [{"message": "Could not resolve"}]})

    with pytest.raises(GitHubError) as raised:
        github.body_edited_at("o", "r", 7)

    assert raised.value.status is None
    assert raised.value.message == "Could not resolve"
