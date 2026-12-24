"""`steps/git_push.py`: a rejected push quotes the remote's own explanation (issue #89 A5,
2026-12-23). The `remote:` lines and the reason of a `! [remote rejected]` line follow
`push rejected`, bounded; git's own non-fast-forward verdict adds nothing; the park kind is
`push_rejected` whichever it is."""

from __future__ import annotations

import pytest

from orchestrator.application.steps.git_push import (
    MAX_EXPLANATION,
    REJECTED,
    REJECTED_BECAUSE,
    GitPushExecutor,
    rejected,
)
from orchestrator.domain.ports.git import GitError
from tests.unit.fakes.git import FakeGit
from tests.unit.step_fixtures import a_context, a_row, a_worktree, an_environment

WORKFLOW_SCOPE = (
    "To https://github.com/acme/app.git\n"
    " ! [remote rejected] chore/bmad-init -> chore/bmad-init (refusing to allow a Personal "
    "Access Token to create or update workflow `.github/workflows/ci.yml` without `workflow` "
    "scope)\n"
    "error: failed to push some refs to 'https://github.com/acme/app.git'"
)
SCOPE_REASON = (
    "refusing to allow a Personal Access Token to create or update workflow "
    "`.github/workflows/ci.yml` without `workflow` scope"
)
RULES = (
    "remote: error: GH013: Repository rule violations found for refs/heads/main.\n"
    "remote: \n"
    "remote: - Changes must be made through a pull request.\n"
    "To https://github.com/acme/app.git\n"
    " ! [remote rejected] main -> main (push declined due to repository rule violations)\n"
)


def test_a_missing_workflow_scope_is_named_in_the_reason() -> None:
    assert rejected(WORKFLOW_SCOPE) == REJECTED_BECAUSE.format(explanation=SCOPE_REASON)


def test_remote_lines_and_the_rejection_reason_are_joined_in_order() -> None:
    assert rejected(RULES) == (
        "push rejected: error: GH013: Repository rule violations found for refs/heads/main."
        " · - Changes must be made through a pull request."
        " · push declined due to repository rule violations"
    )


def test_a_remote_rejection_without_a_reason_is_quoted_whole() -> None:
    assert (
        rejected(" ! [remote rejected] spec/demo") == "push rejected: ! [remote rejected] spec/demo"
    )


@pytest.mark.parametrize(
    "output",
    ["! [rejected] main -> main (fetch first)", "", "fatal: unable to access", "remote:   \n"],
)
def test_git_s_own_verdict_or_nothing_from_the_remote_adds_nothing(output: str) -> None:
    assert rejected(output) == REJECTED


def test_the_explanation_is_bounded() -> None:
    found = rejected("remote: " + "x" * 1000)

    explanation = found.removeprefix("push rejected: ")
    assert len(explanation) == MAX_EXPLANATION
    assert explanation.endswith("…")


def test_the_executor_parks_push_rejected_with_the_explanation_and_the_whole_output() -> None:
    git = FakeGit(push=[GitError(command="git push", exit_code=1, output=WORKFLOW_SCOPE)])
    env = an_environment(worktrees=(a_worktree(),))
    row = a_row(kind="git.push", with_resolved={"branch": "chore/bmad-init"}, path="push")

    result = GitPushExecutor().execute(a_context(row, git=git, env=env))

    assert result.park is not None
    assert result.park.kind == "push_rejected"
    assert result.park.reason == result.reason == f"push rejected: {SCOPE_REASON}"
    assert result.output_ref == WORKFLOW_SCOPE


def test_a_workdir_push_quotes_the_members_remote_too() -> None:
    git = FakeGit(push=[GitError(command="git push", exit_code=1, output=WORKFLOW_SCOPE)])
    with_resolved = {"branch": "feat/x", "workdir": "repos/member"}
    row = a_row(kind="git.push", with_resolved=with_resolved, path="push")

    result = GitPushExecutor().execute(a_context(row, git=git, env=an_environment()))

    assert result.park is not None
    assert (result.park.kind, result.park.reason) == (
        "push_rejected",
        f"push rejected: {SCOPE_REASON}",
    )
