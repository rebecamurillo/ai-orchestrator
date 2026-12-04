"""`git.submodule` names a timeout in its reason (issue #50).

A stalled transfer used to stop the Run with `submodule update failed`, which reads as a
settings problem. The park kind stays `misconfigured` (a change of kind is the spine's,
AD-13); the sentence says what happened — which operation, after how many seconds — so the
Operator reads `retry` as the fix. A failure that is not a timeout keeps its sentence.
"""

from __future__ import annotations

from orchestrator.application.steps.git_submodule import (
    BRANCH_KEY,
    CHECKOUT_FAILED,
    CHECKOUT_TIMED_OUT,
    KIND,
    UPDATE_FAILED,
    UPDATE_TIMED_OUT,
    WORKDIR_KEY,
    GitSubmoduleExecutor,
)
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.ports.git import GitError
from tests.unit.fakes.git import FakeGit
from tests.unit.step_fixtures import a_context, a_row

WORKDIR = "repos/member"
BRANCH = "feat/initiative-7"
SECONDS = 120
TIMEOUT_OUTPUT = f"timeout after {SECONDS} s\nCloning into '{WORKDIR}'..."


def a_submodule_row(**with_resolved: object) -> StepRun:
    return a_row(kind=KIND, with_resolved={"timeout_min": 10, **with_resolved}, path="submodules")


def a_timeout(command: str) -> GitError:
    error = GitError(command=command, exit_code=-1, output=TIMEOUT_OUTPUT)
    error.timeout_seconds = SECONDS
    return error


def test_an_update_that_timed_out_says_so_with_its_seconds() -> None:
    git = FakeGit(submodule_update=[a_timeout("git submodule update --init --recursive")])

    result = GitSubmoduleExecutor().execute(a_context(a_submodule_row(), git=git))

    assert result.status == "error"
    assert result.reason == "submodule update timed out after 120 s"
    assert result.reason == UPDATE_TIMED_OUT.format(seconds=SECONDS)
    assert result.park is not None
    assert result.park.kind == "misconfigured"
    assert result.park.reason == result.reason
    assert result.output_ref == TIMEOUT_OUTPUT


def test_a_checkout_that_timed_out_says_so_with_its_seconds_and_its_workdir() -> None:
    git = FakeGit(submodule_checkout=[a_timeout("git fetch origin")])

    result = GitSubmoduleExecutor().execute(
        a_context(a_submodule_row(**{WORKDIR_KEY: WORKDIR, BRANCH_KEY: BRANCH}), git=git)
    )

    assert result.reason == f"submodule checkout timed out after 120 s: {WORKDIR}"
    assert result.reason == CHECKOUT_TIMED_OUT.format(seconds=SECONDS, path=WORKDIR)
    assert result.park is not None
    assert result.park.kind == "misconfigured"
    assert result.output_ref == TIMEOUT_OUTPUT


def test_a_failure_that_is_not_a_timeout_keeps_its_own_sentence() -> None:
    refused = GitError(command="git submodule update", exit_code=128, output="fatal: denied")
    update = GitSubmoduleExecutor().execute(
        a_context(a_submodule_row(), git=FakeGit(submodule_update=[refused]))
    )
    checkout = GitSubmoduleExecutor().execute(
        a_context(
            a_submodule_row(**{WORKDIR_KEY: WORKDIR, BRANCH_KEY: BRANCH}),
            git=FakeGit(submodule_checkout=[refused]),
        )
    )

    assert update.reason == UPDATE_FAILED
    assert checkout.reason == CHECKOUT_FAILED.format(path=WORKDIR)


def test_the_step_log_names_the_git_command_and_the_timeout_line() -> None:
    """Ask 3 of the issue: the attempt's own log, not only the process log, shows what ran
    and why it stopped."""
    git = FakeGit(submodule_update=[a_timeout("git submodule update --init --recursive")])
    ctx = a_context(a_submodule_row(), git=git)

    GitSubmoduleExecutor().execute(ctx)

    lines = ctx.ports.step_log.writes[0][3]  # type: ignore[union-attr]
    assert "  $ git submodule update --init --recursive" in lines
    assert "  timeout after 120 s" in lines
    assert f"  Cloning into '{WORKDIR}'..." in lines
