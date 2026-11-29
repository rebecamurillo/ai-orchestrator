"""A descendant that left the step's process group goes with the step too (issue #33).

Playwright starts its `webServer` with `detached: true`, which is `setsid()`: the server's
`sh -c` and the `node` under it lead a session of their own, so the group kill of the
step's leader never reaches them. On 2026-11-28 one such server, started by an agent step,
outlived its step by 96 minutes and held the next e2e step's port.

`ESCAPER` reproduces exactly that shape with nothing but Python: the leader starts a child
with `start_new_session=True` (the same `setsid()`), writes its pid, and exits. Every
process these tests signal is one they started; the cleanup kills only the pid the escaper
itself reported.
"""

from __future__ import annotations

import os
import signal
import subprocess
import sys
import threading
import time
from collections.abc import Iterator
from pathlib import Path

import pytest

from orchestrator.infrastructure.process import runner as runner_module
from orchestrator.infrastructure.process.runner import RealProcessRunner

#: Starts a sleeper in a session of its own, records its pid, then lingers `argv[2]` seconds.
ESCAPER = (
    "import subprocess, sys, time\n"
    "p = subprocess.Popen([sys.executable, '-c', 'import time; time.sleep(300)'],"
    " start_new_session=True, stdin=subprocess.DEVNULL,"
    " stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)\n"
    "open(sys.argv[1], 'w').write(str(p.pid))\n"
    "time.sleep(float(sys.argv[2]))\n"
)
GONE_WITHIN_SECONDS = 5.0


def _alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        # Darwin answers EPERM for a zombie another parent has not collected yet
        return False
    return True


def _gone(pid: int) -> bool:
    deadline = time.monotonic() + GONE_WITHIN_SECONDS
    while time.monotonic() < deadline:
        if not _alive(pid):
            return True
        time.sleep(0.05)
    return False


def _escaped_pid(pid_file: Path) -> int:
    deadline = time.monotonic() + GONE_WITHIN_SECONDS
    while time.monotonic() < deadline:
        text = pid_file.read_text() if pid_file.exists() else ""
        if text:
            return int(text)
        time.sleep(0.05)
    raise AssertionError("the escaper never reported its child")


@pytest.fixture
def pid_file(tmp_path: Path) -> Iterator[Path]:
    path = tmp_path / "escaped.pid"
    yield path
    if path.exists() and path.read_text():
        pid = int(path.read_text())
        if _alive(pid):
            os.kill(pid, signal.SIGKILL)


def _start(runner: RealProcessRunner, tmp_path: Path, pid_file: Path, **kwargs: object):
    linger = str(kwargs.pop("linger", 0))
    return runner.start(
        [sys.executable, "-c", ESCAPER, str(pid_file), linger],
        cwd=tmp_path,
        env={},
        log_path=tmp_path / "step.log",
        **kwargs,  # type: ignore[arg-type]
    )


def test_a_child_in_its_own_session_survives_a_bare_group_kill(
    tmp_path: Path, pid_file: Path
) -> None:
    """The premise of issue #33: what `setsid()` started is not in the leader's group."""
    runner = RealProcessRunner()
    handle = _start(runner, tmp_path, pid_file, timeout_min=None, linger=30)
    escaped = _escaped_pid(pid_file)

    assert os.getpgid(escaped) != handle.pgid
    runner_module._signal_group(handle.pgid, signal.SIGKILL)

    assert _alive(escaped)
    runner.wait(handle)


@pytest.mark.parametrize("stall_min", [None, 5.0], ids=["plain wait", "stall watch"])
def test_a_natural_exit_takes_the_child_that_left_the_group(
    tmp_path: Path, pid_file: Path, stall_min: float | None
) -> None:
    runner = RealProcessRunner()
    handle = _start(runner, tmp_path, pid_file, timeout_min=None, stall_min=stall_min)

    outcome = runner.wait(handle)

    assert outcome.exit_code == 0
    assert _gone(_escaped_pid(pid_file))


def test_a_failed_exit_takes_the_child_that_left_the_group(tmp_path: Path, pid_file: Path) -> None:
    failing = 3
    runner = RealProcessRunner()
    handle = runner.start(
        [sys.executable, "-c", ESCAPER + f"sys.exit({failing})\n", str(pid_file), "0"],
        cwd=tmp_path,
        env={},
        timeout_min=None,
        log_path=tmp_path / "step.log",
    )

    outcome = runner.wait(handle)

    assert outcome.exit_code == failing
    assert _gone(_escaped_pid(pid_file))


def test_a_timeout_takes_the_child_that_left_the_group(tmp_path: Path, pid_file: Path) -> None:
    runner = RealProcessRunner()
    handle = _start(runner, tmp_path, pid_file, timeout_min=0.02, linger=60)

    outcome = runner.wait(handle)

    assert outcome.timed_out
    assert _gone(_escaped_pid(pid_file))


def test_a_stall_takes_the_child_that_left_the_group(
    tmp_path: Path, pid_file: Path, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(runner_module, "_POLL_SECONDS", 0.2)
    runner = RealProcessRunner()
    handle = _start(runner, tmp_path, pid_file, timeout_min=None, stall_min=0.01, linger=60)

    outcome = runner.wait(handle)

    assert outcome.stalled
    assert _gone(_escaped_pid(pid_file))


def test_a_cancel_from_another_runner_takes_the_child_that_left_the_group(
    tmp_path: Path, pid_file: Path
) -> None:
    """`cancel` kills through the API's own runner while the walker's is still waiting."""
    walker = RealProcessRunner()
    handle = _start(walker, tmp_path, pid_file, timeout_min=None, linger=60)
    escaped = _escaped_pid(pid_file)
    waiting = threading.Thread(target=walker.wait, args=(handle,))
    waiting.start()

    RealProcessRunner().kill_group(handle.pgid)

    waiting.join(timeout=30)
    assert not waiting.is_alive()
    assert _gone(escaped)


def test_a_process_the_step_did_not_start_is_left_alone(tmp_path: Path, pid_file: Path) -> None:
    """Another step's descendant, started by a second `start`, survives the first's end."""
    runner = RealProcessRunner()
    other_pid_file = tmp_path / "other.pid"
    other = runner.start(
        [sys.executable, "-c", ESCAPER, str(other_pid_file), "60"],
        cwd=tmp_path,
        env={},
        timeout_min=None,
        log_path=tmp_path / "other.log",
    )
    bystander = _escaped_pid(other_pid_file)
    # same worktree, same user, never started through the runner
    outsider = subprocess.Popen(
        [sys.executable, "-c", "import time; time.sleep(60)"],
        cwd=tmp_path,
        start_new_session=True,
    )
    try:
        handle = _start(runner, tmp_path, pid_file, timeout_min=None)
        runner.wait(handle)

        assert _gone(_escaped_pid(pid_file))
        assert _alive(bystander)
        assert outsider.poll() is None
    finally:
        outsider.kill()
        outsider.wait()
        runner.kill_group(other.pgid)
        runner.wait(other)
        swept = _gone(bystander)
        if not swept:
            os.kill(bystander, signal.SIGKILL)
        assert swept
