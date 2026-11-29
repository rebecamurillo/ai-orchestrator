"""`descendants`: finding a start's processes by the marker they inherited (issue #33).

The `/proc` reader is driven against a tree the test writes, so its Linux path runs on every
machine; `ps -E` is exercised for real only where `/proc` is absent (Darwin).
"""

from __future__ import annotations

import os
import signal
import subprocess
import sys
from pathlib import Path

import pytest

from orchestrator.infrastructure.process import descendants
from orchestrator.infrastructure.process.descendants import (
    MARKER_NAME,
    end_marked,
    marked_pids,
    new_marker,
)


def _proc_entry(root: Path, pid: str, environ: bytes | None) -> None:
    (root / pid).mkdir(parents=True)
    if environ is not None:
        (root / pid / "environ").write_bytes(environ)


def test_markers_are_never_shared() -> None:
    assert new_marker() != new_marker()


def test_the_proc_reader_finds_exactly_the_processes_carrying_the_marker(tmp_path: Path) -> None:
    marker = new_marker()
    _proc_entry(tmp_path, "self", b"")
    _proc_entry(tmp_path, "101", f"PATH=/bin\0{MARKER_NAME}={marker}\0".encode())
    _proc_entry(tmp_path, "102", f"{MARKER_NAME}={new_marker()}\0".encode())
    _proc_entry(tmp_path, "103", f"X={MARKER_NAME}={marker}\0".encode())
    _proc_entry(tmp_path, "104", None)  # gone, or not this user's
    (tmp_path / "uptime").write_text("1 1")

    assert marked_pids(marker, proc_root=tmp_path) == [101]


def test_the_proc_reader_never_names_this_process(tmp_path: Path) -> None:
    marker = new_marker()
    _proc_entry(tmp_path, "self", b"")
    _proc_entry(tmp_path, str(os.getpid()), f"{MARKER_NAME}={marker}\0".encode())

    assert marked_pids(marker, proc_root=tmp_path) == []


def test_the_ps_reader_matches_the_whole_assignment_only() -> None:
    marker = new_marker()
    listing = "\n".join(
        [
            f"  201 node server.mjs PATH=/bin {MARKER_NAME}={marker} TERM=dumb",
            f"  202 node other.mjs {MARKER_NAME}={marker}x",
            "  203 sh -c true",
            "garbage line",
            f"  204 sh {MARKER_NAME}={marker}",
        ]
    )

    assert descendants._from_ps(marker, listing) == [201, 204]


@pytest.mark.skipif(Path("/proc/self/environ").exists(), reason="ps -E is the Darwin reader")
def test_the_ps_reader_finds_a_real_child_by_its_environment() -> None:
    marker = new_marker()
    child = subprocess.Popen(
        [sys.executable, "-c", "import time; time.sleep(30)"],
        env={**os.environ, MARKER_NAME: marker},
    )
    try:
        assert marked_pids(marker) == [child.pid]
    finally:
        child.kill()
        child.wait()


def test_nothing_marked_signals_nothing() -> None:
    calls: list[str] = []

    def find(marker: str) -> list[int]:
        calls.append(marker)
        return []

    end_marked("m", grace_seconds=1.0, poll_seconds=0.01, find=find)

    assert calls == ["m"]


def test_a_process_that_leaves_on_sigterm_is_not_sent_sigkill(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sent: list[tuple[int, int]] = []
    listings = iter([[7], []])
    monkeypatch.setattr(descendants.os, "kill", lambda pid, sig: sent.append((pid, sig)))

    end_marked("m", grace_seconds=1.0, poll_seconds=0.01, find=lambda _m: next(listings))

    assert sent == [(7, signal.SIGTERM)]


def test_what_outlives_the_grace_is_sent_sigkill(monkeypatch: pytest.MonkeyPatch) -> None:
    stubborn, vanishing = 7, 8
    sent: list[tuple[int, int]] = []

    def kill(pid: int, sig: int) -> None:
        sent.append((pid, sig))
        if pid == vanishing:
            raise ProcessLookupError

    monkeypatch.setattr(descendants.os, "kill", kill)

    end_marked("m", grace_seconds=0.05, poll_seconds=0.01, find=lambda _m: [stubborn, vanishing])

    assert (stubborn, signal.SIGTERM) in sent
    assert (vanishing, signal.SIGTERM) in sent
    assert sent[-2:] == [(stubborn, signal.SIGKILL), (vanishing, signal.SIGKILL)]
