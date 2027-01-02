"""The instance credentials removed from agent-written columns before they are stored.

A stop reason (and the gate record that repeats it), a session reply, a `spec-gate` verdict
and a trajectory's Story file are the agent's text, and the harness process holds
`LITELLM_API_KEY` and the Langfuse keys (issue #170 item 1, AD-5). The application layer
redacts the Run's Project values; it never holds the instance credentials, so they are
removed here, on every flush of a session the composition root's factory opens, whichever
repository set the column. The composition root passes `stored_secrets`.
"""

from __future__ import annotations

from collections.abc import Iterable, Sequence
from itertools import chain
from typing import Any

from sqlalchemy import event
from sqlalchemy.orm import Session, sessionmaker

from orchestrator.domain.redaction import redact_tree, redaction_forms
from orchestrator.infrastructure.db.models.run import (
    AttemptRow,
    GateRecordRow,
    RunRow,
    StepRunRow,
)
from orchestrator.infrastructure.db.models.trajectory import TrajectoryRow

#: Every column that holds text an agent wrote, by row class. `output_ref` holds a session
#: turn's failure sentence, quoted from the harness's result or log. A gate record's `text`
#: repeats the stop reason; its `payload` is kept, since a senior's answer stored there is
#: what the build agent is resumed with.
SCRUBBED: dict[type, tuple[str, ...]] = {
    RunRow: ("park_reason",),
    StepRunRow: ("reason",),
    AttemptRow: ("output_ref", "reply", "verdict_text", "verdict_fields"),
    GateRecordRow: ("text",),
    TrajectoryRow: ("story_file",),
}


def scrub_rows(rows: Iterable[object], values: Sequence[str]) -> None:
    """Replace every form of `values` in the scrubbed columns of `rows`, in place. A column
    that carries none is left untouched, so an unchanged row is not made dirty."""
    for row in rows:
        for column in SCRUBBED.get(type(row), ()):
            current: Any = getattr(row, column)
            cleaned = redact_tree(current, values)
            if cleaned != current:
                setattr(row, column, cleaned)


def scrub_instance_secrets(factory: sessionmaker[Session], secrets: Sequence[str]) -> None:
    """Make every session `factory` opens scrub `secrets` from the rows it flushes."""
    values = redaction_forms(s for s in secrets if s)
    if not values:
        return

    def before_flush(session: Session, _context: object, _instances: object) -> None:
        scrub_rows(chain(session.new, session.dirty), values)

    event.listen(factory, "before_flush", before_flush)
