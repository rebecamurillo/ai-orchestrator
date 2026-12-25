"""`pr.open`: the branch's pull request, opened or brought up to date (owner request 2026-12-25)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest

from orchestrator.application.steps import pr_open
from orchestrator.application.steps.context import StepContext
from orchestrator.application.steps.pr_open import PrOpenExecutor
from orchestrator.application.steps.registry import executor_for
from orchestrator.domain.ports.github import GitHubError, PullRequest
from orchestrator.infrastructure.workspace.fs import FsWorkspace
from tests.unit.fakes.github import FakeGitHub
from tests.unit.fakes.workspace import FakeWorkspace
from tests.unit.step_fixtures import a_context, a_row, an_environment, without

BRANCH = "fix/issue-12"
PR_MD = "_bmad-output/issues/12/PR.md"
NOTES = (
    "intro line\n# fix: login refused a valid token (#12)\n\n## Defect\nThe token was read twice.\n"
)
OPEN = PullRequest(
    number=40,
    url="https://github.com/acme/widgets/pull/40",
    state="open",
    merged=False,
    head_sha="b" * 40,
    base="main",
)


def run(
    github: FakeGitHub,
    files: dict[str, str] | None = None,
    url: str = "https://github.com/acme/widgets",
    **with_resolved: Any,
) -> tuple[StepContext, Any]:
    resolved = {"branch": BRANCH, **with_resolved}
    row = a_row(kind=pr_open.KIND, with_resolved=resolved, path="pr")
    workspace = FakeWorkspace(files=files or {})
    ctx = a_context(row, env=an_environment(repository_url=url), workspace=workspace)
    ctx = without(ctx, github=github)
    return ctx, PrOpenExecutor().execute(ctx)


def test_the_kind_is_registered() -> None:
    assert isinstance(executor_for("pr.open"), PrOpenExecutor)


def test_a_new_pull_request_takes_its_title_from_the_first_heading_and_closes_the_issue() -> None:
    github = FakeGitHub()

    ctx, result = run(github, {PR_MD: NOTES}, body_file=PR_MD, closes="12", base="develop")

    assert result.status == "done"
    (created,) = github.called("create_pull")
    owner, repo, head, base, title, body = created
    assert (owner, repo, head, base) == ("acme", "widgets", BRANCH, "develop")
    assert title == "fix: login refused a valid token (#12)"
    assert body == "intro line\n\n## Defect\nThe token was read twice.\n\nCloses #12"
    url = "https://github.com/acme/widgets/pull/100"
    assert result.output_ref == url
    assert result.reason == f"opened pull request #100: {url}"
    log = ctx.ports.step_log.writes[-1][3]  # type: ignore[union-attr]
    assert f"  {url}" in log


def test_the_base_defaults_to_the_default_branch_and_the_title_to_the_branch() -> None:
    github = FakeGitHub()

    _, result = run(github)

    (created,) = github.called("create_pull")
    assert created[3] == "main"
    assert created[4] == BRANCH
    assert created[5] == ""
    assert result.status == "done"


def test_a_given_title_wins_and_the_body_keeps_its_heading() -> None:
    github = FakeGitHub()

    run(github, {PR_MD: NOTES}, body_file=PR_MD, title="Custom")

    (created,) = github.called("create_pull")
    assert created[4] == "Custom"
    assert created[5].startswith("intro line\n# fix:")


def test_a_body_without_heading_keeps_the_branch_as_title() -> None:
    github = FakeGitHub()

    run(github, {PR_MD: "just text"}, body_file=PR_MD, closes=7)

    (created,) = github.called("create_pull")
    assert created[4] == BRANCH
    assert created[5] == "just text\n\nCloses #7"


@pytest.mark.parametrize("already", ["Fixes #12", "closes: #12", "This resolves #12."])
def test_a_body_that_already_closes_the_issue_gets_no_second_line(already: str) -> None:
    github = FakeGitHub()

    run(github, {PR_MD: f"# t\n{already}"}, body_file=PR_MD, closes="12")

    assert github.called("create_pull")[0][5] == already


def test_closing_another_number_still_adds_the_line() -> None:
    assert pr_open.closes_already("Fixes #123", 12) is False
    assert pr_open.full_body("", 12, "") == "Closes #12"


def test_an_open_pull_request_for_the_same_base_is_reused_and_updated() -> None:
    elsewhere = PullRequest(41, "u41", "open", False, "c" * 40, "release")
    github = FakeGitHub(pull_requests=[(BRANCH, elsewhere), (BRANCH, OPEN)])

    _, result = run(github, {PR_MD: NOTES}, body_file=PR_MD)

    assert github.called("create_pull") == []
    assert github.bodies[40][0] == "fix: login refused a valid token (#12)"
    assert result.status == "done"
    assert result.reason == f"updated pull request #40: {OPEN.url}"
    assert result.output_ref == OPEN.url


def test_a_body_over_the_limit_is_cut_with_a_note_and_keeps_the_closing_line() -> None:
    github = FakeGitHub()

    run(github, {PR_MD: "# t\n" + "x" * 70_000}, body_file=PR_MD, closes="12")

    body = github.called("create_pull")[0][5]
    assert len(body) == pr_open.MAX_BODY
    assert body.endswith(f"the full text is {PR_MD} on the branch.\n\nCloses #12")


def test_a_cut_body_without_a_file_names_the_body_file_generically() -> None:
    assert "the body file" in pr_open.full_body("y" * 70_000, None, "")


@pytest.mark.parametrize(
    ("with_resolved", "reason"),
    [
        ({"branch": ""}, "pr.open needs a branch and a base"),
        ({"closes": "twelve"}, "pr.open: closes 'twelve' is not an issue number"),
        (
            {"body_file": "missing.md"},
            "pr.open: body_file missing.md does not exist in the worktree",
        ),
        ({"body_file": "../x.md"}, "pr.open: body_file ../x.md is outside the worktree"),
    ],
)
def test_an_unusable_with_parks_misconfigured(with_resolved: dict[str, str], reason: str) -> None:
    github = FakeGitHub()

    _, result = run(github, **with_resolved)

    assert result.park is not None and result.park.kind == "misconfigured"
    assert result.reason == reason
    assert github.calls == []


def test_a_blank_default_branch_with_no_base_parks() -> None:
    row = a_row(kind=pr_open.KIND, with_resolved={"branch": BRANCH})
    ctx = without(a_context(row, env=an_environment(default_branch="")), github=FakeGitHub())

    result = PrOpenExecutor().execute(ctx)

    assert result.reason == "pr.open needs a branch and a base"


def test_github_refusing_parks_misconfigured_with_its_message() -> None:
    refused = GitHubError(
        status=422,
        message="Validation Failed; No commits between main and fix/issue-12",
        exchange="POST /repos/acme/widgets/pulls → 422: Validation Failed; No commits between …",
    )

    ctx, result = run(FakeGitHub(fail={"create_pull": [refused]}))

    assert result.park is not None and result.park.kind == "misconfigured"
    assert result.reason == (
        "opening the pull request fix/issue-12 → main: GitHub answered 422: "
        '"Validation Failed; No commits between main and fix/issue-12"'
    )
    log = ctx.ports.step_log.writes[-1][3]  # type: ignore[union-attr]
    assert log[-1].startswith("parked misconfigured: opening the pull request")


def test_another_host_parks_misconfigured() -> None:
    _, result = run(FakeGitHub(), url="git@gitlab.com:acme/widgets.git")

    assert result.park is not None and result.park.kind == "misconfigured"
    assert result.reason.startswith("pr.open needs a GitHub repository")


def test_a_body_file_under_a_link_is_not_read() -> None:
    github = FakeGitHub()
    row = a_row(kind=pr_open.KIND, with_resolved={"branch": BRANCH, "body_file": PR_MD})
    workspace = FakeWorkspace(files={PR_MD: NOTES})
    workspace.links.add("_bmad-output/issues/12")
    ctx = without(a_context(row, workspace=workspace), github=github)

    result = PrOpenExecutor().execute(ctx)

    assert result.park is not None and result.park.kind == "misconfigured"
    assert result.reason == (
        f"pr.open: body_file {PR_MD} is a symbolic link, or lies under one; it is not read"
    )
    assert github.calls == []


def test_a_linked_body_file_never_posts_what_it_points_at(tmp_path: Path) -> None:
    """Review probe F3: a link to the backend's environment must not become a public body."""
    root = tmp_path / "wt"
    (root / "issues").mkdir(parents=True)
    secret = tmp_path / "backend.env"
    secret.write_text("# x\nGITHUB_TOKEN=ghp_SECRET\n")
    (root / "issues" / "PR.md").symlink_to(secret)
    github = FakeGitHub()
    row = a_row(kind=pr_open.KIND, with_resolved={"branch": BRANCH, "body_file": "issues/PR.md"})
    ctx = a_context(row, workspace=FsWorkspace(str(root)))  # type: ignore[arg-type]

    result = PrOpenExecutor().execute(without(ctx, github=github))

    assert result.park is not None and result.park.kind == "misconfigured"
    assert github.called("create_pull") == []
    assert "ghp_SECRET" not in repr(github.calls)
