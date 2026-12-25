"""`domain/ports/github.py` and its shared fake (issue workflows, 2026-12-25)."""

from __future__ import annotations

import pytest

from orchestrator.domain.ports.github import (
    CheckRun,
    CheckSuite,
    CommitStatus,
    GitHub,
    GitHubError,
    Issue,
    LabelEvent,
    PullRequest,
)
from tests.unit.fakes.github import MAINTAINER, MERGE_SHA, FakeGitHub

ISSUE = Issue(
    number=7,
    title="t",
    state="open",
    labels=("bug",),
    author="a",
    url="u",
    created_at="c",
    updated_at="d",
    body="b",
)
NOT_FOUND = 404
OPEN = PullRequest(number=3, url="p", state="open", merged=False, head_sha="s1", base="main")


def test_the_fake_satisfies_the_port() -> None:
    assert isinstance(FakeGitHub(), GitHub)


@pytest.mark.parametrize(
    ("status", "unreadable"),
    [(None, True), (500, True), (503, True), (429, True), (404, False), (422, False), (403, False)],
)
def test_an_error_is_unreadable_only_without_an_answer_on_a_5xx_or_a_rate_limit(
    status: int | None, unreadable: bool
) -> None:
    error = GitHubError(status=status, message="m", exchange="GET /x → m")

    assert error.unreadable is unreadable
    assert str(error) == "GET /x → m"
    assert (error.status, error.message, error.exchange) == (status, "m", "GET /x → m")


def test_the_fake_answers_issues_and_refuses_an_unknown_number() -> None:
    github = FakeGitHub(issues=[ISSUE])

    assert github.issue("o", "r", 7) == ISSUE
    assert github.issue_comments("o", "r", 7) == ()
    with pytest.raises(GitHubError) as raised:
        github.issue("o", "r", 8)
    assert raised.value.status == NOT_FOUND
    assert github.called("issue") == [("o", "r", 7), ("o", "r", 8)]


def test_the_fake_creates_updates_merges_and_deletes() -> None:
    github = FakeGitHub(pull_requests=[("feat/x", OPEN)])

    assert github.pulls("o", "r", "feat/x", "open") == (OPEN,)
    created = github.create_pull("o", "r", head="feat/y", base="main", title="T", body="B")
    assert github.bodies[created.number] == ("T", "B")
    assert github.update_pull("o", "r", 3, title="T2", body="B2") == OPEN
    assert github.merge_pull("o", "r", 3, sha="s1", method="squash") == MERGE_SHA
    assert github.pulls("o", "r", "feat/x", "open") == ()
    assert github.pulls("o", "r", "feat/x", "closed")[0].merged is True
    github.delete_branch("o", "r", "feat/x")
    assert github.deleted == ["feat/x"]


def test_the_fake_moves_to_the_next_poll_after_the_statuses_and_repeats_the_last() -> None:
    first = ((CheckRun("ci", "in_progress", None, "u"),), ())
    second = ((), (CommitStatus("ci", "success", "u"),))
    github = FakeGitHub(checks={"s": [first, second]})

    assert github.check_runs("o", "r", "s") == first[0]
    assert github.statuses("o", "r", "s") == ()
    assert github.check_runs("o", "r", "s") == ()
    assert github.statuses("o", "r", "s") == second[1]
    assert github.statuses("o", "r", "s") == second[1]
    assert github.check_runs("o", "r", "unknown") == ()


def test_a_scripted_failure_is_consumed_one_call_at_a_time() -> None:
    error = GitHubError(status=None, message="down", exchange="GET → down")
    github = FakeGitHub(fail={"statuses": [error, None]})

    with pytest.raises(GitHubError):
        github.statuses("o", "r", "s")
    assert github.statuses("o", "r", "s") == ()
    assert github.statuses("o", "r", "s") == ()


def test_a_rate_limited_refusal_is_unreadable() -> None:
    limited = GitHubError(status=403, message="m", exchange="e", rate_limited=True)

    assert limited.unreadable is True
    assert GitHubError(status=403, message="m", exchange="e").rate_limited is False


def test_the_fake_answers_suites_rules_and_issue_times() -> None:
    queued = (CheckSuite("github-actions", "queued", 0),)
    done = (CheckSuite("github-actions", "completed", 2),)
    github = FakeGitHub(
        suites={"s": [queued, done]},
        required={"main": ("ci",)},
        labelled_at={(7, "bug"): "t1"},
        edited_at={7: "t0"},
    )

    assert github.check_suites("o", "r", "s") == queued
    assert github.check_suites("o", "r", "s") == done
    assert github.check_suites("o", "r", "s") == done
    assert github.check_suites("o", "r", "other") == ()
    assert github.required_checks("o", "r", "main") == ("ci",)
    assert github.required_checks("o", "r", "dev") == ()
    assert github.label_applied("o", "r", 7, "bug") == LabelEvent("t1", MAINTAINER)
    assert github.label_applied("o", "r", 7, "ui") is None
    by_author = FakeGitHub(labelled_at={(7, "bug"): "t1"}, labelled_by={(7, "bug"): "a"})
    assert by_author.label_applied("o", "r", 7, "bug") == LabelEvent("t1", "a")
    assert github.body_edited_at("o", "r", 7) == "t0"
    assert github.body_edited_at("o", "r", 8) is None
