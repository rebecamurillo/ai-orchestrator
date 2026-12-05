"""An `agent` row is dispatched onto fresh remote refs (issue #53, 2026-12-05).

A harness never holds `GITHUB_TOKEN` (AD-5, hard rule 5), so an agent told to `git fetch`
fails on `could not read Username` and blocks. The engine fetches the origin into the base
clone before each dispatch, with the instance credential, so the agent reads `origin/*` as
the remote holds it now and never needs to fetch. A fetch that fails parks before any
commit is placed or any harness started, the same as every other prepare-phase refusal.
"""

from __future__ import annotations

from pathlib import Path

from orchestrator.application.steps.agent import AgentExecutor
from orchestrator.application.steps.remote_refs import REFRESH_FAILED
from orchestrator.domain.ports.git import GitError
from tests.unit.application.steps.agent_fixtures import HEAD_SHA, ROW_PATH, a_world
from tests.unit.fakes.git import FakeGit

BASE_DIR = Path("/work/acme/widgets/base")


def test_the_origin_is_fetched_before_the_harness_is_started() -> None:
    world = a_world(git=FakeGit(head_sha=[HEAD_SHA]))

    AgentExecutor().execute(world.ctx)

    assert world.git.called("fetch_base") == [(BASE_DIR, "main")]
    assert [call["method"] for call in world.harness.calls] == ["start", "wait"]
    # before the WIP sweep's first question of the tree: nothing is prepared on stale refs
    assert world.git.calls[0][0] == "fetch_base"


def test_a_failed_fetch_parks_before_any_commit_or_dispatch() -> None:
    refusal = GitError(command="git fetch", exit_code=128, output="could not read from remote")
    world = a_world(git=FakeGit(fetch_base=[refusal], head_sha=[HEAD_SHA]))

    result = AgentExecutor().execute(world.ctx)

    assert result.status == "error"
    assert result.reason == REFRESH_FAILED
    assert result.output_ref == "could not read from remote"
    assert result.park is not None
    assert (result.park.kind, result.park.path) == ("misconfigured", ROW_PATH)
    assert world.git.called("commit") == []
    assert world.harness.calls == []
    assert world.attempts.attempts[world.attempt.id].start_sha is None
