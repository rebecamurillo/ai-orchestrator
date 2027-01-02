"""The e2e files that reach the work volume by two routes ask the container first (issue #158).

`GatesFixture._either` (`test_gates_fixture_route.py`) already does: inside a Run both the
host route and the container route succeed, and the host one lands in the session's own
`/work`, which the e2e stack does not mount. Four older e2e files kept a host-first copy of
the same two routes. Each is driven here with `subprocess.run` replaced, so what is proved is
the order and the fall-through, not git.
"""

from __future__ import annotations

import subprocess
from collections.abc import Callable
from pathlib import Path
from typing import Any

import pytest

from tests.e2e import test_repo_init, test_signals
from tests.e2e.test_clone_check import DOCKER_TIMEOUT_SECONDS, Fixtures
from tests.e2e.test_story_file_frontmatter import SpecOrigins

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

    def routes(self) -> list[str]:
        return ["container" if call[0][:5] == CONTAINER_PREFIX else "host" for call in self.calls]


def completed(
    returncode: int, stdout: str = "", stderr: str = ""
) -> subprocess.CompletedProcess[str]:
    return subprocess.CompletedProcess([], returncode, stdout, stderr)


def clone_check_make(tmp_path: Path) -> object:
    return Fixtures(tmp_path).make()


def story_file_make(tmp_path: Path) -> object:
    return SpecOrigins(tmp_path).make_with("manifest", {"e1/stories.yaml": "text"})


def repo_init_read_back(tmp_path: Path) -> object:
    return test_repo_init.read_back(tmp_path, "origin")


def signals_run_check(tmp_path: Path) -> object:
    return test_signals.run_check([str(tmp_path), str(tmp_path / "worktree"), "branch"])


DRIVERS: list[Callable[[Path], object]] = [
    clone_check_make,
    story_file_make,
    repo_init_read_back,
    signals_run_check,
]

EVERY_FILE = pytest.mark.parametrize("drive", DRIVERS, ids=lambda drive: drive.__name__)


def drive_with(
    drive: Callable[[Path], object],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    fake: FakeRun,
) -> object:
    monkeypatch.setattr(subprocess, "run", fake)
    return drive(tmp_path)


@EVERY_FILE
def test_the_container_is_asked_first_and_the_host_is_never_touched_when_it_answers(
    drive: Callable[[Path], object], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake = FakeRun(container=completed(0, "from the container"), host=completed(0, "from host"))

    drive_with(drive, tmp_path, monkeypatch, fake)

    assert fake.routes() == ["container"]


@EVERY_FILE
def test_the_host_answers_when_no_backend_container_is_running(
    drive: Callable[[Path], object], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake = FakeRun(
        container=completed(1, stderr='service "backend-api" is not running'),
        host=completed(0, "from the host"),
    )

    drive_with(drive, tmp_path, monkeypatch, fake)

    assert fake.routes() == ["container", "host"]


@EVERY_FILE
@pytest.mark.parametrize(
    "refusal",
    [FileNotFoundError("docker"), subprocess.TimeoutExpired("docker", DOCKER_TIMEOUT_SECONDS)],
    ids=["no-docker-binary", "no-answer-in-time"],
)
def test_a_container_route_that_cannot_run_falls_through_to_the_host(
    drive: Callable[[Path], object],
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
    refusal: BaseException,
) -> None:
    fake = FakeRun(container=refusal, host=completed(0, "from the host"))

    drive_with(drive, tmp_path, monkeypatch, fake)

    assert fake.routes() == ["container", "host"]


@EVERY_FILE
def test_every_route_is_bounded(
    drive: Callable[[Path], object], tmp_path: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    fake = FakeRun(container=completed(1, stderr="not running"), host=completed(0))

    drive_with(drive, tmp_path, monkeypatch, fake)

    assert [call[1].get("timeout") for call in fake.calls] == [DOCKER_TIMEOUT_SECONDS] * 2
