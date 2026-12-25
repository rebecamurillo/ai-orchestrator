"""In-memory `RunStatusReader` — the one fake for that port (AD-18). Reuse it.

`answers` is read one per call, the last one repeating, so a test can cancel a Run between two
polls of a wait. An answer that is a `RunStatusUnreadable` is raised instead of returned. A Run
the test names nothing for is `running`.
"""

from __future__ import annotations

from uuid import UUID

from orchestrator.domain.ports.run_status import RunStatusUnreadable

Answer = str | None | RunStatusUnreadable


class FakeRunStatus:
    def __init__(self, answers: list[Answer] | None = None) -> None:
        self.answers: list[Answer] = list(answers or ["running"])
        self.asked: list[UUID] = []

    def status(self, run_id: UUID) -> str | None:
        self.asked.append(run_id)
        answer = self.answers.pop(0) if len(self.answers) > 1 else self.answers[0]
        if isinstance(answer, RunStatusUnreadable):
            raise answer
        return answer
