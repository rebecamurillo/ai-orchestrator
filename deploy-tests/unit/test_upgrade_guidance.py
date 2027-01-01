"""`install.sh upgrade` says what to do next (issue #115, 2027-01-01).

An exit-3 refusal adds, after the unchanged row lines, the way forward: wait for the work in
flight and run the same `upgrade --tag` again; for a `session` row, that a waiting conversation does
not stop the upgrade, and the hold → `upgrade-prepare` → `upgrade` order only for a release that
changes `DBOS_APPLICATION_VERSION` (it cancels every waiting conversation); where that is
documented. Without a registry token in the shell, the text names the two variables, that `.env`
and an earlier `docker login` are not read, and `--no-pull`; an unattended run stops with an
`error:` line. Docker and curl are the shims of `test_upgrade.py`.
"""

from __future__ import annotations

import json
import re
import subprocess

import pytest
from test_upgrade import (
    EXIT_WORKING,
    NEW,
    RUN_ID,
    Folder,
    _activity,
    _assert_refused_untouched,
    _calls,
    _hashes,
    _out,
    _run,
    _serve_activity,
    _upgrade,
    _working,
    folder,
    needs_bash,
)

from tests.unit.conftest import REPO_ROOT

__all__ = ["folder"]

ROW = (
    f"run {RUN_ID} (orders-api / story 4) step epic/story/implement (agent) "
    "working since 2026-11-11T10:05:00Z"
)
WAIT = (
    "wait for it to end, then run the same upgrade command again "
    f"(./install.sh upgrade --tag {NEW}, with the options you used)"
)
AGAIN = (
    "a waiting conversation does not stop this upgrade: "
    "run the same command again once the turn ends"
)
CANCELS = "upgrade-prepare cancels every initiative conversation that waits for the operator"
GUIDE = (
    "this order is documented in the guide page host/upgrade, § Initiative conversations, "
    "and in README.md § Upgrading of this folder"
)
SESSION_LINE = "a session turn is answering"
PREPARE = "/api/v1/instance/upgrade-prepare"
NO_TOKEN = {"GHCR_TOKEN": "", "GITHUB_TOKEN": ""}
ENV_FILE_TOKEN = "ghp_from_env_file_0123"


def _session(run_id: str = RUN_ID) -> dict[str, object]:
    return {**_working(run_id=run_id), "kind": "session"}


def _serve_409(folder: Folder, rows: list[dict[str, object]]) -> dict[str, str]:
    problem = {
        "type": "about:blank",
        "title": "a step is working",
        "status": 409,
        "detail": "one step is working",
        "errors": rows,
    }
    (folder.served / "hold.json").write_text(json.dumps(problem, indent=2))
    return {"SHIM_HOLD_CODE": "409", "SHIM_HOLD_FILE": str(folder.served / "hold.json")}


def _assert_prepare_order(stderr: str) -> None:
    hold = stderr.index("POST /api/v1/instance/hold")
    prepare = stderr.index(PREPARE, hold)
    assert stderr.index(f"./install.sh upgrade --tag {NEW}", prepare) > prepare


# ── AC1: an agent row ────────────────────────────────────────────────────────


@needs_bash
def test_a_working_agent_row_refuses_with_the_row_and_the_wait_line(folder: Folder) -> None:
    _serve_activity(folder, _activity(working=[_working()]))
    before = _hashes(folder.path)

    result = _upgrade(folder)

    assert result.returncode == EXIT_WORKING, _out(result)
    assert ROW in result.stderr
    assert WAIT in result.stderr
    assert result.stderr.index(ROW) < result.stderr.index(WAIT)
    assert GUIDE in result.stderr
    assert "README.md § Upgrading" in result.stderr
    _assert_refused_untouched(folder, before, result)


# ── AC2: a session row ───────────────────────────────────────────────────────


@needs_bash
@pytest.mark.parametrize("count", [1, 2])
def test_a_session_row_names_the_prepare_order_and_the_guide(folder: Folder, count: int) -> None:
    rows = [_session(), _session(run_id="0192f3a0-0000-7000-8000-000000000003")][:count]
    _serve_activity(folder, _activity(working=rows))

    result = _upgrade(folder)

    assert result.returncode == EXIT_WORKING, _out(result)
    _assert_prepare_order(result.stderr)
    assert result.stderr.count(SESSION_LINE) == 1
    assert result.stderr.count(PREPARE) == 1
    assert AGAIN in result.stderr
    assert "only a release that changes DBOS_APPLICATION_VERSION" in result.stderr
    assert CANCELS in result.stderr
    assert "Initiative conversations" in result.stderr
    assert "host/upgrade" in result.stderr
    assert GUIDE in result.stderr


# ── AC3: no session row ──────────────────────────────────────────────────────


@needs_bash
def test_rows_without_a_session_do_not_name_upgrade_prepare(folder: Folder) -> None:
    consult = {**_working(run_id="0192f3a0-0000-7000-8000-000000000004"), "kind": "consult"}
    _serve_activity(folder, _activity(working=[_working(), consult]))

    result = _upgrade(folder)

    assert result.returncode == EXIT_WORKING, _out(result)
    assert "upgrade-prepare" not in result.stderr
    assert SESSION_LINE not in result.stderr
    assert CANCELS not in result.stderr
    assert WAIT in result.stderr
    assert GUIDE in result.stderr


# ── AC4: a 409 hold ──────────────────────────────────────────────────────────


@needs_bash
def test_a_409_hold_with_a_session_row_gives_the_same_advice(folder: Folder) -> None:
    shim = _serve_409(folder, [_session()])
    before = _hashes(folder.path)

    result = _upgrade(folder, **shim)

    assert result.returncode == EXIT_WORKING, _out(result)
    stderr = result.stderr
    assert "refused: nothing was changed" in stderr
    row = ROW.replace("(agent)", "(session)")
    assert row in stderr
    assert stderr.index(row) < stderr.index(WAIT)
    _assert_prepare_order(stderr)
    assert AGAIN in stderr
    assert CANCELS in stderr
    assert GUIDE in stderr
    assert not any(c.startswith("DELETE") for c in _calls(folder, "curl"))
    assert not any("pg_dump" in c for c in _calls(folder, "docker"))
    assert _hashes(folder.path) == before
    assert not (folder.path / ".upgrade").exists()


# ── AC5: no run calls upgrade-prepare ────────────────────────────────────────


def _setup_agent(folder: Folder) -> dict[str, str]:
    _serve_activity(folder, _activity(working=[_working()]))
    return {}


def _setup_session(folder: Folder) -> dict[str, str]:
    _serve_activity(folder, _activity(working=[_session()]))
    return {}


def _setup_mixed(folder: Folder) -> dict[str, str]:
    consult = {**_working(run_id="0192f3a0-0000-7000-8000-000000000004"), "kind": "consult"}
    _serve_activity(folder, _activity(working=[_working(), consult]))
    return {}


def _setup_409(folder: Folder) -> dict[str, str]:
    return _serve_409(folder, [_session()])


def _setup_success(folder: Folder) -> dict[str, str]:
    return {}


@needs_bash
@pytest.mark.parametrize(
    ("setup", "code"),
    [
        (_setup_agent, EXIT_WORKING),
        (_setup_session, EXIT_WORKING),
        (_setup_mixed, EXIT_WORKING),
        (_setup_409, EXIT_WORKING),
        (_setup_success, 0),
    ],
    ids=["agent", "session", "agent-consult", "hold-409", "success"],
)
def test_no_run_calls_upgrade_prepare(folder: Folder, setup: object, code: int) -> None:
    assert callable(setup)
    shim = setup(folder)

    result = _upgrade(folder, **shim)

    assert result.returncode == code, _out(result)
    curl = _calls(folder, "curl")
    assert not any(PREPARE in c for c in curl), curl
    assert len([c for c in curl if c.startswith("POST") and "/api/v1/instance/hold" in c]) <= 1


# ── AC6: the token prompt ────────────────────────────────────────────────────


@needs_bash
def test_the_token_prompt_names_the_variables_the_shell_and_no_pull(folder: Folder) -> None:
    result = _run(folder, "upgrade", "--tag", NEW, answers="ghp_typed_0123\ny\n", **NO_TOKEN)

    assert result.returncode == 0, _out(result)
    assert "logged in to ghcr.io" in result.stdout, result.stdout
    before = result.stdout[: result.stdout.index("logged in to ghcr.io")]
    for name in ("GHCR_TOKEN", "GITHUB_TOKEN", ".env", "docker login", "--no-pull"):
        assert name in before, name
    assert "ghp_typed_0123" not in _out(result)


# ── AC7, AC8: no token ───────────────────────────────────────────────────────


def _error_line(result: subprocess.CompletedProcess[str]) -> str:
    lines = [line for line in result.stderr.splitlines() if line.startswith("error:")]
    assert len(lines) == 1, result.stderr
    return lines[0]


def _assert_no_token_stop(folder: Folder, result: subprocess.CompletedProcess[str]) -> str:
    assert result.returncode == 1, _out(result)
    line = _error_line(result)
    for name in ("GHCR_TOKEN", "GITHUB_TOKEN", ".env", "--no-pull"):
        assert name in line, (name, line)
    assert not (folder.path / ".upgrade").exists()
    assert not any(c.startswith("login") for c in _calls(folder, "docker"))
    return line


@needs_bash
@pytest.mark.parametrize("mode", ["closed-stdin", "yes"])
def test_no_token_exits_1_with_an_error_naming_variables_and_no_pull(
    folder: Folder, mode: str
) -> None:
    if mode == "yes":
        result = _run(folder, "upgrade", "--tag", NEW, "--yes", **NO_TOKEN)
    else:
        result = _run(folder, "upgrade", "--tag", NEW, answers="", **NO_TOKEN)

    _assert_no_token_stop(folder, result)


@needs_bash
def test_a_token_in_the_env_file_is_not_used(folder: Folder) -> None:
    with (folder.path / ".env").open("a") as fh:
        fh.write(f"GITHUB_TOKEN={ENV_FILE_TOKEN}\n")

    result = _run(folder, "upgrade", "--tag", NEW, answers="", **NO_TOKEN)

    _assert_no_token_stop(folder, result)
    assert ENV_FILE_TOKEN not in result.stdout
    assert ENV_FILE_TOKEN not in result.stderr


# ── AC9: the upgrade page and its README block ───────────────────────────────


def _page_body() -> str:
    text = (REPO_ROOT / "guide" / "host" / "upgrade.md").read_text()
    return text.split("\n---\n", 1)[1].strip()


def _readme_block() -> str:
    readme = (REPO_ROOT / "deploy" / "README.md").read_text()
    match = re.search(r"<!-- guide:upgrade -->\n(.*?)<!-- /guide -->", readme, re.S)
    assert match
    return match.group(1).strip()


def _refusals(body: str) -> str:
    match = re.search(r"^- \*\*Refusals\*\*(.*?)(?=^- |\Z)", body, re.S | re.M)
    assert match, body
    return " ".join(match.group(1).split())


def test_the_upgrade_page_and_the_readme_block_document_the_token_and_exit_3() -> None:
    page, block = _page_body(), _readme_block()
    for body in (page, block):
        flat = " ".join(body.split())
        for name in (
            "GHCR_TOKEN",
            "GITHUB_TOKEN",
            "shell environment",
            ".env",
            "docker login",
            "--no-pull",
        ):
            assert name in flat, name
        refusals = _refusals(body)
        assert "wait for it to end" in refusals
        assert "does not block this upgrade, so run the same `upgrade` again" in refusals
        assert "cancels every initiative conversation" in refusals
        assert "§ Initiative conversations" in refusals
        assert PREPARE not in refusals
        assert "./install.sh upgrade" not in refusals
    assert page == block
