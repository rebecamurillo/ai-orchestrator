"""`GatesFixture._either` writes where the stack's backend can read (issue #158).

Inside a Run the session is itself a container with its own `/work`, so running the script on
the host succeeds there and lands the repositories where the e2e backend does not mount. The
container route is therefore tried first; it answers only when a `backend-api` container of
the compose project is running, and where none is (CI runs the backend as a process on the
runner) the host route is the one that works.
"""

from __future__ import annotations

import subprocess
from pathlib import Path
from typing import Any

import pytest

from tests.e2e.helpers.gates_fixture import DOCKER_TIMEOUT_SECONDS, GatesFixture

CONTAINER_PREFIX = ["docker", "compose", "exec", "-T", "backend-api"]

Answer = subprocess.CompletedProcess[str] | BaseException


class FakeRun:
    """A `subprocess.run` whose answer is chosen per route: the container one or the host one."""

    def __init__(self, container: Answer, host: Answer) -> None:
        self.container = container
        self.host = host
        self.calls: list[tuple[list[str], dict[str, Any]]] = []

    def __call__(self, command: list[str], **options: Any) -> subprocess.CompletedProcess[str]:
        self.calls.append((command, options))
        answer: Answer = self.container if command[:5] == CONTAINER_PREFIX else self.host
        if isinstance(answer, BaseException):
            raise answer
        return answer


def completed(
    returncode: int, stdout: str = "", stderr: str = ""
) -> subprocess.CompletedProcess[str]:
    return subprocess.CompletedProcess([], returncode, stdout, stderr)


def either(tmp_path: Path, monkeypatch: pytest.MonkeyPatch, fake: FakeRun) -> str:
    monkeypatch.setattr(subprocess, "run", fake)
    fixture = GatesFixture(tmp_path, "1.0.0")
    return fixture._either("true", ["here"], ["inside"], "do the thing")


def test_the_container_is_asked_first_and_the_host_is_never_touched_when_it_answers(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake = FakeRun(container=completed(0, "from the container"), host=completed(0, "from the host"))

    assert either(tmp_path, monkeypatch, fake) == "from the container"
    assert [call[0][:5] for call in fake.calls] == [CONTAINER_PREFIX]
    assert fake.calls[0][0][5:] == ["sh", "-c", "true", "sh", "inside"]


def test_the_host_answers_when_no_backend_container_is_running(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake = FakeRun(
        container=completed(1, stderr='service "backend-api" is not running'),
        host=completed(0, "from the host"),
    )

    assert either(tmp_path, monkeypatch, fake) == "from the host"
    assert [call[0][:5] == CONTAINER_PREFIX for call in fake.calls] == [True, False]
    assert fake.calls[1][0] == ["sh", "-c", "true", "sh", "here"]


@pytest.mark.parametrize(
    "refusal",
    [FileNotFoundError("docker"), subprocess.TimeoutExpired("docker", DOCKER_TIMEOUT_SECONDS)],
)
def test_a_container_route_that_cannot_run_falls_through_to_the_host(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch, refusal: BaseException
) -> None:
    fake = FakeRun(container=refusal, host=completed(0, "from the host"))

    assert either(tmp_path, monkeypatch, fake) == "from the host"


def test_every_route_is_bounded(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    fake = FakeRun(container=completed(1, stderr="not running"), host=completed(0))

    either(tmp_path, monkeypatch, fake)

    assert [call[1]["timeout"] for call in fake.calls] == [DOCKER_TIMEOUT_SECONDS] * 2


def test_when_both_routes_fail_the_failure_names_both_refusals(
    tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake = FakeRun(
        container=completed(1, stderr="container said no"),
        host=completed(2, stderr="host said no"),
    )

    with pytest.raises(pytest.fail.Exception) as raised:
        either(tmp_path, monkeypatch, fake)

    message = str(raised.value)
    assert "do the thing" in message
    assert "in the backend-api container: container said no" in message
    assert "on this host: host said no" in message
    assert [call[0][:5] == CONTAINER_PREFIX for call in fake.calls] == [True, False]
