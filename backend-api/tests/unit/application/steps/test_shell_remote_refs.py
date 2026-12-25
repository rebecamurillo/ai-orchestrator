"""A `run:` row reads fresh remote refs, every time it runs (issue #53, 2026-12-05).

The row diffing `origin/main...origin/spec/example` parked, the Operator fixed the spec
branch on the remote and sent `retry`, and the row parked again on the same path: nothing
had fetched since the Run started. The fetch now comes before the command, in the engine.
"""

from __future__ import annotations

from pathlib import Path

from orchestrator.application.steps.remote_refs import REFRESH_FAILED
from orchestrator.application.steps.shell import ShellExecutor
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.ports.git import GitError
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.process import FakeProcessRunner
from tests.unit.step_fixtures import BASE_DIR, DEFAULT_BRANCH, a_context, a_row

COMMAND = "git diff --name-only origin/main...origin/spec/example"


def a_check_row() -> StepRun:
    return a_row(
        kind="shell", with_resolved={"command": COMMAND, "timeout_min": 5}, path="out-of-folder"
    )


def test_the_origin_is_fetched_and_the_command_then_runs() -> None:
    git = FakeGit()
    runner = FakeProcessRunner()

    result = ShellExecutor().execute(a_context(a_check_row(), git=git, process=runner))

    assert result.status == "done"
    assert git.called("fetch_base") == [(Path(BASE_DIR), DEFAULT_BRANCH)]
    assert [call["cmd"] for call in runner.called("start")] == [COMMAND]


def test_a_failed_fetch_parks_and_runs_no_command() -> None:
    """The fetch comes first: a command run on refs that could not be refreshed would judge
    the stale data the fetch exists to replace."""
    refusal = GitError(command="git fetch", exit_code=128, output="could not read from remote")
    runner = FakeProcessRunner()

    result = ShellExecutor().execute(
        a_context(a_check_row(), git=FakeGit(fetch_base=[refusal]), process=runner)
    )

    assert result.status == "error"
    assert result.reason == REFRESH_FAILED
    assert result.output_ref == "could not read from remote"
    assert result.park is not None
    assert result.park.kind == "misconfigured"
    assert runner.calls == []
