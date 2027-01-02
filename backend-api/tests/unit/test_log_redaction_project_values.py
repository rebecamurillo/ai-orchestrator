"""A Run's Project variable values are redacted on every path out of `RealLogReader`
(issue #157; AD-34 "every project variable is treated as secret", AD-5, hard rule 5).

`test_log_redaction.py` covers the instance's own credentials. This module covers the values
only the Run a log belongs to knows: the reader takes the Run id from the log's folder
(`logs/{run_id}/…`, the layout `application/steps/context.log_path` defines) and asks a
resolver for that Run's Project values.
"""

from __future__ import annotations

import ast
import json
from collections.abc import Callable, Sequence
from pathlib import Path
from uuid import UUID

import pytest

from orchestrator.domain.redaction import MIN_LINE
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


def test_for_runs_keeps_the_instance_secrets_and_adds_the_runs_values(tmp_path: Path) -> None:
    path = a_run_log(tmp_path, RUN_ID, f"{INSTANCE} and {PROJECT_VALUE}")
    bound = RealLogReader((INSTANCE,)).for_runs(project_values)

    assert bound.tail(path, 40) == [f"{REDACTION} and {REDACTION}"]


# ── the forms a value takes in a stream-json log (issue #157 review) ─────────

#: A value, and the line a harness writes when a tool prints `SECRET=<value>`.
QUOTED = 'pa"ss-word-157'
BACKSLASHED = "pa\\ss-word-157"
NON_ASCII = "pässwörd-157"
PEM = "-----BEGIN KEY-----\nAAAABBBBCCCC\n-----END KEY-----"


def tool_result(value: str, *, ensure_ascii: bool = True) -> str:
    event = {"type": "tool_result", "content": f"SECRET={value}"}
    return json.dumps(event, ensure_ascii=ensure_ascii)


def doubly_encoded(value: str) -> str:
    inner = json.dumps({"stdout": f"SECRET={value}"}, ensure_ascii=False)
    return json.dumps({"type": "user", "content": inner}, ensure_ascii=False)


FORMS = {
    "a quote, escaped": (QUOTED, tool_result(QUOTED)),
    "a backslash, escaped": (BACKSLASHED, tool_result(BACKSLASHED)),
    "non-ascii, ensure_ascii": (NON_ASCII, tool_result(NON_ASCII)),
    "non-ascii, as written": (NON_ASCII, tool_result(NON_ASCII, ensure_ascii=False)),
    "escaped twice": (QUOTED, doubly_encoded(QUOTED)),
    "a multi-line value in json": (PEM, tool_result(PEM)),
    "a multi-line value printed by a shell": (PEM, f"SECRET={PEM}"),
}


def read(reader: RealLogReader, path: str, how: str) -> str:
    if how == "tail":
        return "\n".join(reader.tail(path, 40))
    if how == "page":
        page = reader.read_from(path, 0, 200)
        assert page is not None
        return "\n".join(page[0])
    raw = reader.read_raw(path)
    assert raw is not None
    return raw.decode()


def leaked_pieces(value: str) -> list[str]:
    """Every text that would show the value, or a long line of it, in clear."""
    pieces = [value, json.dumps(value)[1:-1], json.dumps(value, ensure_ascii=False)[1:-1]]
    pieces += [line.strip() for line in value.splitlines() if len(line.strip()) >= MIN_LINE]
    return pieces


@pytest.mark.parametrize("how", ["tail", "page", "download"])
@pytest.mark.parametrize(("value", "line"), FORMS.values(), ids=FORMS.keys())
def test_every_form_of_a_project_value_is_redacted_on_every_read(
    tmp_path: Path, value: str, line: str, how: str
) -> None:
    path = a_run_log(tmp_path, RUN_ID, "starting", line, "done")

    text = read(a_reader(lambda _run_id: (value,)), path, how)

    assert REDACTION in text
    assert "starting" in text
    assert "done" in text
    for piece in leaked_pieces(value):
        assert piece not in text


def test_the_instance_secrets_are_not_expanded(tmp_path: Path) -> None:
    """Only Project values get the escaped forms; the instance's credentials keep the literal
    match `test_log_redaction.py` pins."""
    secret = 'sk-"inst-157'
    path = a_run_log(tmp_path, RUN_ID, json.dumps({"k": secret}))

    assert a_reader(lambda _run_id: ()).tail(path, 40) == [json.dumps({"k": secret})]
    assert RealLogReader((secret,)).tail(path, 40) == [json.dumps({"k": secret})]


# ── every composition root binds the reader to the Run's Project values ──────


def _is_reader(node: ast.AST) -> bool:
    return (
        isinstance(node, ast.Call)
        and isinstance(node.func, ast.Name)
        and node.func.id == "RealLogReader"
    )


@pytest.mark.parametrize("root", ROOTS, ids=lambda p: p.name)
def test_the_composition_root_hands_the_reader_the_runs_project_values(root: Path) -> None:
    """Each `RealLogReader(log_secrets(settings))` a root builds is bound with `.for_runs(…)`,
    so no root reads a Run's log with the instance's credentials alone."""
    tree = ast.parse(root.read_text())
    readers = [node for node in ast.walk(tree) if _is_reader(node)]
    bound = [
        node.func.value
        for node in ast.walk(tree)
        if isinstance(node, ast.Call)
        and isinstance(node.func, ast.Attribute)
        and node.func.attr == "for_runs"
        and _is_reader(node.func.value)
        and len(node.args) == 1
    ]

    assert readers, f"{root.name} builds no RealLogReader"
    assert [ast.unparse(r) for r in readers] == ["RealLogReader(log_secrets(settings))"] * len(
        readers
    )
    assert len(bound) == len(readers), f"{root.name} builds a reader with no run-values resolver"
