"""A `shell` row runs with the Project env, filtered like tier-2 commands (issue #40).

Operator decision 2027-01-01 on issue #40: the code follows the spine's kinds table and the
guide ("command in the worktree with the Project env"). The Project's variables reach the
command through `command_env`'s filter; a Project with no variables, or no resolved
environment, still starts the command with an empty caller env.
"""

from __future__ import annotations

from orchestrator.application.steps.context import ProjectContext
from orchestrator.application.steps.shell import ShellExecutor
from orchestrator.domain.entities.step_run import StepRun
from tests.unit.fakes.process import FakeProcessRunner
from tests.unit.step_fixtures import a_context, a_row, an_environment, without

COMMAND = 'echo "$FOO"'


def a_shell_row() -> StepRun:
    return a_row(kind="shell", with_resolved={"command": COMMAND, "timeout_min": 5})


def test_a_project_variable_reaches_the_shell_command() -> None:
    runner = FakeProcessRunner()
    env = an_environment(project=ProjectContext(env_vars={"FOO": "bar"}))

    result = ShellExecutor().execute(a_context(a_shell_row(), env=env, process=runner))

    assert result.status == "done"
    [call] = runner.called("start")
    assert call["env"] == {"FOO": "bar"}


def test_orchestrator_credentials_in_the_project_env_never_reach_the_shell_command() -> None:
    runner = FakeProcessRunner()
    env = an_environment(
        project=ProjectContext(
            env_vars={
                "FOO": "bar",
                "GITHUB_TOKEN": "x",
                "DATABASE_URL": "x",
                "LITELLM_API_KEY": "x",
                "LANGFUSE_SECRET_KEY": "x",
                "ORCHESTRATOR_TOKEN": "x",
                "OTEL_LOG_X": "x",
            }
        )
    )

    ShellExecutor().execute(a_context(a_shell_row(), env=env, process=runner))

    [call] = runner.called("start")
    assert call["env"] == {"FOO": "bar"}


def test_a_project_without_variables_starts_the_command_with_an_empty_env() -> None:
    runner = FakeProcessRunner()
    env = an_environment(project=ProjectContext(env_vars={}))

    ShellExecutor().execute(a_context(a_shell_row(), env=env, process=runner))

    [call] = runner.called("start")
    assert call["env"] == {}


def test_a_row_without_a_resolved_environment_starts_the_command_with_an_empty_env() -> None:
    runner = FakeProcessRunner()

    ShellExecutor().execute(without(a_context(a_shell_row(), process=runner), run_env=None))

    [call] = runner.called("start")
    assert call["env"] == {}
