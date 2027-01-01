"""A Run's Project variable values are redacted on every path out of `RealLogReader`
(issue #157; AD-34 "every project variable is treated as secret", AD-5, hard rule 5).

`test_log_redaction.py` covers the instance's own credentials. This module covers the values
only the Run a log belongs to knows: the reader takes the Run id from the log's folder
(`logs/{run_id}/…`, the layout `application/steps/context.log_path` defines) and asks a
resolver for that Run's Project values.
"""

from __future__ import annotations

import ast
from collections.abc import Callable, Sequence
from pathlib import Path
from uuid import UUID

import pytest

from orchestrator.infrastructure.process.logs import RealLogReader
from orchestrator.infrastructure.redact import REDACTION
from tests.unit.conftest import REPO_ROOT

INSTANCE = "sk-instance-credential-157"
PROJECT_VALUE = "proj-value-157"
RUN_ID = UUID("01940000-0000-7000-8000-000000000157")
OTHER_RUN_ID = UUID("01940000-0000-7000-8000-000000000158")

#: The three composition roots that build a `RealLogReader` for a Run's logs.
ROOTS = (
    REPO_ROOT / "backend-api" / "src" / "orchestrator" / "api" / "providers.py",
    REPO_ROOT / "backend-api" / "src" / "orchestrator" / "api" / "providers_step_drawer.py",
    REPO_ROOT / "backend-api" / "src" / "orchestrator" / "infrastructure" / "dbos" / "startup.py",
)


def project_values(run_id: UUID) -> Sequence[str]:
    return (PROJECT_VALUE,) if run_id == RUN_ID else ()


def a_reader(resolver: Callable[[UUID], Sequence[str]] = project_values) -> RealLogReader:
    try:
        return RealLogReader((INSTANCE,), run_values=resolver)
    except TypeError as exc:
        pytest.fail(f"RealLogReader cannot be handed the Run's Project values: {exc}")


def a_run_log(tmp_path: Path, run_id: UUID, *lines: str) -> str:
    folder = tmp_path / "logs" / str(run_id)
    folder.mkdir(parents=True, exist_ok=True)
    log = folder / "001-1.log"
    log.write_text("".join(f"{line}\n" for line in lines), encoding="utf-8")
    return str(log)


def test_the_tail_redacts_the_runs_project_value(tmp_path: Path) -> None:
    path = a_run_log(tmp_path, RUN_ID, f"token={PROJECT_VALUE}")

    assert a_reader().tail(path, 40) == [f"token={REDACTION}"]


def test_the_paged_log_redacts_the_runs_project_value(tmp_path: Path) -> None:
    path = a_run_log(tmp_path, RUN_ID, f"token={PROJECT_VALUE}")
    result = a_reader().read_from(path, 0, 200)

    assert result is not None
    assert result[0] == [f"token={REDACTION}"]
    assert result[1] == Path(path).stat().st_size


def test_the_download_redacts_the_runs_project_value(tmp_path: Path) -> None:
    path = a_run_log(tmp_path, RUN_ID, f"token={PROJECT_VALUE}")
    raw = a_reader().read_raw(path)

    assert raw is not None
    assert PROJECT_VALUE.encode() not in raw
    assert raw == f"token={REDACTION}\n".encode()


def test_an_instance_credential_is_still_redacted_beside_a_project_value(tmp_path: Path) -> None:
    path = a_run_log(tmp_path, RUN_ID, f"{INSTANCE} and {PROJECT_VALUE}")

    assert a_reader().tail(path, 40) == [f"{REDACTION} and {REDACTION}"]


def test_a_log_of_another_run_is_not_affected_by_this_projects_values(tmp_path: Path) -> None:
    path = a_run_log(tmp_path, OTHER_RUN_ID, f"token={PROJECT_VALUE}")

    assert a_reader().tail(path, 40) == [f"token={PROJECT_VALUE}"]


def test_a_project_with_no_variables_reads_exactly_as_today(tmp_path: Path) -> None:
    path = a_run_log(tmp_path, RUN_ID, f"token={PROJECT_VALUE}", f"key={INSTANCE}")

    assert a_reader(lambda _run_id: ()).tail(path, 40) == [
        f"token={PROJECT_VALUE}",
        f"key={REDACTION}",
    ]


@pytest.mark.parametrize("root", ROOTS, ids=lambda p: p.name)
def test_the_composition_root_hands_the_reader_the_runs_project_values(root: Path) -> None:
    calls = [
        node
        for node in ast.walk(ast.parse(root.read_text()))
        if isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id == "RealLogReader"
    ]

    assert calls, f"{root.name} builds no RealLogReader"
    for call in calls:
        assert "log_secrets(settings)" in [ast.unparse(a) for a in call.args]
        assert "run_values" in [k.arg for k in call.keywords], (
            f"{root.name} builds {ast.unparse(call)} with no run-values resolver"
        )
