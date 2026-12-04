"""`infrastructure/git/group_process.py`: one git command, its whole process group, its output.

Real processes, because the claims are about processes: a timed-out command's children do
not outlive it (issue #50 — `git submodule update` clones in children that a pid-only kill
left running in the worktree), `SIGTERM` comes first so git can remove what it half made,
and what the command wrote before it was stopped is handed back rather than dropped.
"""

from __future__ import annotations

import os
import signal
import sys
import time
from pathlib import Path

import pytest

from orchestrator.infrastructure.git.group_process import GroupTimedOut, run_in_group

ENV = {"PATH": os.environ.get("PATH") or "/usr/bin:/bin"}
SHORT = 0.5


def alive(pid: int) -> bool:
    try:
        os.kill(pid, 0)
    except ProcessLookupError:
        return False
    except PermissionError:
        # Darwin answers EPERM for a zombie: it is not running
        return False
    return True


def gone_within(pid: int, seconds: float) -> bool:
    deadline = time.monotonic() + seconds
    while time.monotonic() < deadline:
        if not alive(pid):
            return True
        time.sleep(0.05)
    return not alive(pid)


def test_a_command_that_finishes_answers_its_exit_code_and_both_streams() -> None:
    finished = run_in_group(["sh", "-c", "echo out; echo err >&2; exit 3"], ENV, SHORT * 10)

    assert (finished.returncode, finished.stdout, finished.stderr) == (3, "out\n", "err\n")


def test_a_timeout_hands_back_what_the_command_wrote_before_it() -> None:
    with pytest.raises(GroupTimedOut) as stopped:
        run_in_group(["sh", "-c", "echo 'Cloning into repos/member...' >&2; sleep 60"], ENV, SHORT)

    assert "Cloning into repos/member..." in stopped.value.output


def test_a_timeout_stops_the_children_too_not_only_the_command() -> None:
    """The issue-#50 orphan: a child that kept writing into the worktree after the row
    reported the timeout."""
    script = "sleep 60 & echo $!; wait"

    with pytest.raises(GroupTimedOut) as stopped:
        run_in_group(["sh", "-c", script], ENV, SHORT)

    child = int(stopped.value.output.split()[0])
    assert gone_within(child, 5)


def test_sigterm_comes_first_so_the_command_can_clean_up_after_itself() -> None:
    """git removes a half-made clone on SIGTERM and cannot on SIGKILL."""
    script = 'trap "echo cleaned up; exit 1" TERM; echo started; sleep 60 & wait'

    with pytest.raises(GroupTimedOut) as stopped:
        run_in_group(["sh", "-c", script], ENV, SHORT)

    assert stopped.value.output.split() == ["started", "cleaned", "up"]


def test_a_command_that_ignores_sigterm_is_killed_after_the_grace() -> None:
    script = 'trap "" TERM; echo $$; while :; do sleep 0.1; done'
    started = time.monotonic()

    with pytest.raises(GroupTimedOut) as stopped:
        run_in_group(["sh", "-c", script], ENV, SHORT, grace=SHORT)

    assert time.monotonic() - started < SHORT * 10
    assert gone_within(int(stopped.value.output.split()[0]), 5)


def test_a_descendant_that_escaped_the_group_cannot_hold_the_caller_forever(
    tmp_path: Path,
) -> None:
    """A process that leads a session of its own is outside the group and may keep the
    output pipes open; the caller still returns, with whatever output it could read."""
    pid_file = tmp_path / "escaped.pid"
    escape = (
        "import subprocess, sys, time\n"
        "p = subprocess.Popen(['sleep', '60'], start_new_session=True)\n"
        f"open({str(pid_file)!r}, 'w').write(str(p.pid))\n"
        "time.sleep(60)\n"
    )
    try:
        with pytest.raises(GroupTimedOut) as stopped:
            run_in_group([sys.executable, "-c", escape], ENV, SHORT * 2, grace=SHORT, drain=SHORT)
        assert stopped.value.output == ""
    finally:
        if pid_file.exists():
            os.kill(int(pid_file.read_text()), signal.SIGKILL)
