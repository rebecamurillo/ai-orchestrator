"""`application/steps/remote_refs.py`: the engine fetches before a row reads `origin/*`.

Issue #53 (2026-12-05): a `run:` row diffing `origin/main...origin/spec/example` judged the
refs the Run started with, so a `retry` after the remote was fixed parked on the same path;
and an agent told to fetch could not, holding no credential (AD-5). The fetch is the
engine's, with the instance credential, once per execution of the row.
"""

from __future__ import annotations

from pathlib import Path

from orchestrator.application.steps.remote_refs import REFRESH_FAILED, refresh
from orchestrator.domain.ports.git import GitError
from tests.unit.fakes.git import FakeGit
from tests.unit.step_fixtures import (
    BASE_DIR,
    DEFAULT_BRANCH,
    a_context,
    a_row,
    without,
)

FETCH_OUTPUT = "fatal: unable to access 'https://github.com/acme/widgets.git/': timed out"


def test_the_base_clone_is_fetched_for_the_runs_default_branch() -> None:
    git = FakeGit()

    assert refresh(a_context(a_row(kind="shell", with_resolved={}), git=git)) is None
    assert git.called("fetch_base") == [(Path(BASE_DIR), DEFAULT_BRANCH)]


def test_each_execution_fetches_again() -> None:
    """A `retry` is a new execution of the row, so it reads what the remote holds now."""
    git = FakeGit()
    ctx = a_context(a_row(kind="shell", with_resolved={}), git=git)

    refresh(ctx)
    refresh(ctx)

    assert len(git.called("fetch_base")) == 2  # noqa: PLR2004 — one per execution


def test_a_row_before_any_worktree_fetches_nothing() -> None:
    git = FakeGit()

    assert refresh(a_context(a_row(kind="shell", with_resolved={}), git=git, cwd=None)) is None
    assert git.calls == []


def test_a_context_without_a_run_environment_fetches_nothing() -> None:
    git = FakeGit()
    ctx = without(a_context(a_row(kind="shell", with_resolved={}), git=git), run_env=None)

    assert refresh(ctx) is None
    assert git.calls == []


def test_a_failed_fetch_parks_misconfigured_with_gits_own_output() -> None:
    """Never swallowed and never retried here (hard rule 7): the Operator's `retry` is the
    next try, and it fetches again."""
    refusal = GitError(command="git fetch", exit_code=128, output=FETCH_OUTPUT)
    row = a_row(kind="shell", with_resolved={}, path="out-of-folder")
    result = refresh(a_context(row, git=FakeGit(fetch_base=[refusal])))

    assert result is not None
    assert result.status == "error"
    assert result.reason == REFRESH_FAILED
    assert result.output_ref == FETCH_OUTPUT
    assert result.park is not None
    assert (result.park.kind, result.park.reason, result.park.path) == (
        "misconfigured",
        REFRESH_FAILED,
        "out-of-folder",
    )
