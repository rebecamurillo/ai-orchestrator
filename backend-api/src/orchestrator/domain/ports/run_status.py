"""The `RunStatusReader` port: the stored status of one Run, read while a row is running.

A cancel stops a process row by killing its process group (AD-13, AD-14), and stops the walk
at its next step. A row that runs no process and waits inside one attempt (`pr.merge` waiting
for checks) has neither, so it asks this port, on every poll and just before it acts on the
outside world. It reads; it never writes a status (AD-8, hard rule 4).
"""

from __future__ import annotations

from typing import Protocol, runtime_checkable
from uuid import UUID


class RunStatusUnreadable(Exception):
    """The status could not be read (the database did not answer). Its message names the
    error's class, never a connection string."""


@runtime_checkable
class RunStatusReader(Protocol):
    def status(self, run_id: UUID) -> str | None:
        """The Run's status token as last committed, or `None` when no such Run is stored;
        raises `RunStatusUnreadable` when it cannot be read."""
        ...
