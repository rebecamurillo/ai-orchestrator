"""`start` holds no Run lock across pre-flight's network reads (issue #168, item 3).

Issue #168 (2027-01-02), follow-up of #145: pre-flight and planning (which call
`Git.ls_remote`) run before the Run's row lock is taken; the lock covers only re-validation,
the `started_by_operator` record and the commit. The Run is still locked, recorded and
enqueued afterwards.
"""

from __future__ import annotations

from typing import Any

import pytest

from tests.unit.application.templates import plan_fixtures as fixtures
from tests.unit.application.test_start_signal import StartHarness, a_saved_run


def test_no_ls_remote_is_made_while_the_start_signal_holds_the_runs_lock(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    git = fixtures.repo_init_git()
    harness = StartHarness(git=git)
    saved = a_saved_run()
    locked_during_remote_reads: list[bool] = []
    ls_remote = git.ls_remote

    def spy(*args: Any, **kwargs: Any) -> Any:
        locked = ("get_for_update", saved.id) in harness.run_repo.calls or harness.uow.is_open
        locked_during_remote_reads.append(locked)
        return ls_remote(*args, **kwargs)

    monkeypatch.setattr(git, "ls_remote", spy)

    harness.start(saved)

    assert locked_during_remote_reads
    assert not any(locked_during_remote_reads)
    assert ("get_for_update", saved.id) in harness.run_repo.calls
    assert "started_by_operator" in harness.gate_events(saved)
    assert harness.stored_run(saved).engine_ref != {}
