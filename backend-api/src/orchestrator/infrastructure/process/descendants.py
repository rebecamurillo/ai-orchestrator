"""The processes one `start` led to, found by the marker they inherited (issue #33).

**Why a marker and not the process group.** A descendant that calls `setsid()` — Playwright's
`webServer`, any `detached: true` Node spawn, a daemonising script — leads a session and a
group of its own, and once its parent exits it is reparented to PID 1, so neither the group
nor the parent chain leads back to the step that started it. Its environment does: a child
inherits it whatever session it leads. `start` gives every command one name of its own,
`ORCH_PROCESS_SCOPE`, holding a value no other `start` shares, and whoever ends the command
ends every process still carrying that value.

**What it never reaches.** Only processes whose environment holds this exact value, which by
construction are descendants of the one `start` that minted it; never a process found by its
port, its working directory or its name. A process that clears its own environment (`env -i`)
or one that runs under another user is not found, and is not this module's to end.

**How it reads an environment.** Linux: `/proc/<pid>/environ`, readable for every process of
the same user, which is every process the backend's user `agent` started. Darwin, the
development machine: `ps -E`, which appends the launch environment of this user's own
processes to the command. Both read the environment the process was started with.
"""

from __future__ import annotations

import os
import signal
import subprocess
import time
import uuid
from collections.abc import Callable, Iterable
from pathlib import Path

#: The one name the runner adds to every command's environment beside its five.
MARKER_NAME = "ORCH_PROCESS_SCOPE"
PROC_ROOT = Path("/proc")
PS_COMMAND = ("ps", "-A", "-E", "-ww", "-o", "pid=,command=")


def new_marker() -> str:
    return uuid.uuid4().hex


def marked_pids(marker: str, *, proc_root: Path = PROC_ROOT) -> list[int]:
    """Every live process but this one whose launch environment carries `marker`."""
    if (proc_root / "self" / "environ").exists():
        found = _from_proc(marker, proc_root)
    else:
        found = _from_ps(marker, _ps_listing())
    return [pid for pid in found if pid != os.getpid()]


def end_marked(
    marker: str,
    *,
    grace_seconds: float,
    poll_seconds: float,
    find: Callable[[str], list[int]] = marked_pids,
) -> None:
    """`SIGTERM` every marked process, the grace, then `SIGKILL` whatever still carries it."""
    pids = find(marker)
    if not pids:
        return
    _signal_each(pids, signal.SIGTERM)
    deadline = time.monotonic() + grace_seconds
    while time.monotonic() < deadline:
        time.sleep(poll_seconds)
        if not find(marker):
            return
    _signal_each(find(marker), signal.SIGKILL)


def _from_proc(marker: str, proc_root: Path) -> list[int]:
    needle = f"{MARKER_NAME}={marker}".encode()
    found = []
    for entry in proc_root.iterdir():
        if not entry.name.isdigit():
            continue
        try:
            environ = (entry / "environ").read_bytes()
        except OSError:
            # gone since the listing, or not readable by this user: not this step's either way
            continue
        if needle in environ.split(b"\0"):
            found.append(int(entry.name))
    return found


def _ps_listing() -> str:
    completed = subprocess.run(  # fixed argv, no shell
        PS_COMMAND, capture_output=True, text=True, check=False
    )
    return completed.stdout


def _from_ps(marker: str, listing: str) -> list[int]:
    needle = f"{MARKER_NAME}={marker}"
    found = []
    for line in listing.splitlines():
        pid, _, command = line.strip().partition(" ")
        if pid.isdigit() and needle in command.split():
            found.append(int(pid))
    return found


def _signal_each(pids: Iterable[int], sig: int) -> None:
    for pid in pids:
        try:
            os.kill(pid, sig)
        except OSError:
            # already gone, which is what this was for
            continue
