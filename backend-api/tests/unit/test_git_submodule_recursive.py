"""`steps/git_submodule.py`'s update form (issue #89 A2, 2026-12-23): `recursive: false`
reaches the port, a row that leaves it out calls the port exactly as before, and a failed
update names the submodule git stopped on."""

from __future__ import annotations

from pathlib import Path

import pytest

from orchestrator.application.steps.git_submodule import (
    AMBIGUOUS_FORM,
    UPDATE_FAILED,
    UPDATE_FAILED_AT,
    GitSubmoduleExecutor,
    update_failed,
)
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.ports.git import GitError
from tests.unit.fakes.git import FakeGit
from tests.unit.step_fixtures import WORKTREE, a_context, a_row

NESTED = "repos/alpha/vendor/lib"


def a_submodule_row(**with_resolved: object) -> StepRun:
    return a_row(kind="git.submodule", with_resolved=with_resolved, path="submodules")


def refused(output: str) -> GitError:
    return GitError(command="git submodule update --init --recursive", exit_code=1, output=output)


@pytest.mark.parametrize(
    ("declared", "called"),
    [
        ({}, (Path(WORKTREE),)),
        ({"update": True}, (Path(WORKTREE),)),
        ({"recursive": True}, (Path(WORKTREE),)),
        ({"recursive": False}, (Path(WORKTREE), False)),
        ({"update": True, "recursive": False}, (Path(WORKTREE), False)),
    ],
)
def test_only_recursive_false_asks_the_port_for_a_shallow_update(
    declared: dict[str, object], called: tuple[object, ...]
) -> None:
    git = FakeGit(submodule_update=[("repos/alpha",)])

    result = GitSubmoduleExecutor().execute(a_context(a_submodule_row(**declared), git=git))

    assert git.called("submodule_update") == [called]
    assert (result.status, result.reason) == ("done", "initialized repos/alpha")


def test_recursive_beside_a_checkout_key_is_the_ambiguous_form() -> None:
    row = a_submodule_row(recursive=False, workdir="repos/alpha", branch="feat/x")

    result = GitSubmoduleExecutor().execute(a_context(row, git=FakeGit()))

    assert result.park is not None
    assert result.park.reason == AMBIGUOUS_FORM


def test_a_nested_submodule_with_no_url_is_named_on_the_park() -> None:
    output = (
        f"fatal: No url found for submodule path '{NESTED}' in .gitmodules\n"
        "fatal: Failed to recurse into submodule path 'repos/alpha'"
    )
    git = FakeGit(submodule_update=[refused(output)])

    result = GitSubmoduleExecutor().execute(a_context(a_submodule_row(), git=git))

    assert result.park is not None
    assert result.park.kind == "misconfigured"
    assert result.park.reason == result.reason == UPDATE_FAILED_AT.format(path=NESTED)
    assert result.output_ref == output


@pytest.mark.parametrize(
    ("output", "path"),
    [
        ("fatal: no submodule mapping found in .gitmodules for path 'repos/beta'", "repos/beta"),
        (
            f"fatal: clone of 'https://github.com/acme/lib.git' into submodule path "
            f"'{WORKTREE}/{NESTED}' failed",
            NESTED,
        ),
        ("fatal: Unable to fetch in submodule path 'repos/gamma'", "repos/gamma"),
        (
            "fatal: Fetched in submodule path 'repos/gamma', but it did not contain abc",
            "repos/gamma",
        ),
        ("fatal: Unable to checkout 'abc123' in submodule path 'repos/delta'", "repos/delta"),
        ("fatal: Failed to recurse into submodule path 'repos/alpha'", "repos/alpha"),
        ("fatal: clone of 'u' into submodule path '/elsewhere/lib' failed", "/elsewhere/lib"),
    ],
)
def test_each_way_git_names_the_failing_submodule_is_read(output: str, path: str) -> None:
    assert update_failed(output, Path(WORKTREE)) == UPDATE_FAILED_AT.format(path=path)


def test_an_output_that_names_no_submodule_keeps_the_bare_sentence() -> None:
    assert update_failed("fatal: unable to access remote", Path(WORKTREE)) == UPDATE_FAILED
