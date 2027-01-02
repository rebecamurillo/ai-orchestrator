"""A `shell` row, run by the real `RealProcessRunner`, sees the Project env (issue #40).

Operator decision 2027-01-01 on issue #40: a Project variable `FOO=bar` and a row
`run: echo "$FOO"` write `bar` to the row log, while `PATH` (like the runner's other base
names) still comes from the runner and wins over a Project variable of the same name.
"""

from __future__ import annotations

import os
from dataclasses import replace
from pathlib import Path

from orchestrator.application.steps.context import ProjectContext, log_path
from orchestrator.application.steps.shell import ShellExecutor
from orchestrator.infrastructure.process.runner import RealProcessRunner
from tests.unit.step_fixtures import a_context, a_row, an_environment

COMMAND = 'printf "%s\\n%s\\n" "$FOO" "$PATH"'


def test_a_shell_row_logs_the_project_variable_under_the_runners_path(tmp_path: Path) -> None:
    row = a_row(kind="shell", with_resolved={"command": COMMAND, "timeout_min": 1})
    env = an_environment(project=ProjectContext(env_vars={"FOO": "bar", "PATH": "/evil"}))
    made = a_context(row, env=env, process=RealProcessRunner(), cwd=str(tmp_path))
    ctx = replace(made, ports=replace(made.ports, work_dir=str(tmp_path)))

    result = ShellExecutor().execute(ctx)

    assert result.status == "done"
    foo, path = log_path(ctx).read_text().splitlines()[:2]
    assert foo == "bar"
    assert path != "/evil"
    assert path == os.environ.get("PATH")
