"""One git command in a process group of its own, stopped as a group when it outlives its time.

**Why a group (issue #50).** `git submodule update` and `git clone` do their transfers in
child processes. Killing only the command left those children running, still writing into
the worktree after the row had reported its timeout — and a re-run then met their half-made
state. `start_new_session=True` puts every child in the command's group, and the group is
what is signalled.

**Why `SIGTERM` before `SIGKILL`.** git removes a half-made clone when it is terminated and
cannot when it is killed. The group gets `TERM_GRACE_SECONDS` to do that, then `SIGKILL`.

**Why the drain is bounded.** A descendant that leads a session of its own is outside the
group and may still hold the output pipes; the caller gets what was read and returns
rather than waiting on a process it cannot signal.

This is not `infrastructure/process/runner.py`: that runner writes a log file and is
awaited by a step, while a git command's output is captured and redacted by the adapter
before anything stores it (AD-5).
"""

from __future__ import annotations

import contextlib
import os
import signal
import subprocess
from dataclasses import dataclass

#: How long a terminated group has to exit before it is killed.
TERM_GRACE_SECONDS = 5.0

#: How long the output is read for once the group has been killed.
DRAIN_SECONDS = 5.0


@dataclass(frozen=True)
class Finished:
    returncode: int
    stdout: str
    stderr: str


class GroupTimedOut(Exception):
    """The command outlived its timeout and its group was stopped; `output` is what it wrote."""

    def __init__(self, output: str) -> None:
        super().__init__("timed out")
        self.output = output


def run_in_group(
    command: list[str],
    env: dict[str, str],
    timeout: float,
    *,
    grace: float = TERM_GRACE_SECONDS,
    drain: float = DRAIN_SECONDS,
) -> Finished:
    """Run `command` to completion, or stop its whole group and raise `GroupTimedOut`."""
    process = subprocess.Popen(  # fixed argv, no shell
        command,
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
        start_new_session=True,
    )
    try:
        stdout, stderr = process.communicate(timeout=timeout)
    except subprocess.TimeoutExpired:
        raise GroupTimedOut(_stop(process, grace, drain)) from None
    return Finished(process.returncode, stdout, stderr)


def _stop(process: subprocess.Popen[str], grace: float, drain: float) -> str:
    """Terminate the group, kill what is left, and answer with everything it wrote."""
    _signal_group(process.pid, signal.SIGTERM)
    try:
        stdout, stderr = process.communicate(timeout=grace)
    except subprocess.TimeoutExpired:
        _signal_group(process.pid, signal.SIGKILL)
        try:
            stdout, stderr = process.communicate(timeout=drain)
        except subprocess.TimeoutExpired:
            return _abandon(process)
    # the leader exited on SIGTERM; a member that closed its pipes may not have
    _signal_group(process.pid, signal.SIGKILL)
    return (stdout or "") + (stderr or "")


def _abandon(process: subprocess.Popen[str]) -> str:
    """The pipes are held by a process outside the group: reap the leader, close the pipes."""
    process.wait()
    for stream in (process.stdout, process.stderr):
        if stream is not None:
            stream.close()
    return ""


def _signal_group(pgid: int, sig: int) -> None:
    """A group with no members left is already what this asked for."""
    with contextlib.suppress(OSError):
        os.killpg(pgid, sig)
