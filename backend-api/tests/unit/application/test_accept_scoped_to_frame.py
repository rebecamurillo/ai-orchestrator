"""An AD-17 accept holds for the frame of the row it answered (issue #2, Operator triage
2026-12-25 and 2026-12-31; spine AD-17, "excluded from every later check in the same story
frame").

Each case writes the accept the way the Run does — `signal_run` `continue` on the
`protected_path` park, or the senior's `accept` through `apply_step_result` — reads the Run's
environment back off the stored Run with the reader the walker uses, and then asks the agent
tail's AD-17 check (`agent_tail.protected`) about a later row whose attempt modified the
accepted file, which is an anchor of that row's own frame.

- an accept inside a story frame does not reach the next story frame;
- an accept outside any loop does not reach a row inside a story frame;
- the same frame, a later row outside any loop after a root accept, and a list recorded before
  the fix (read as Run-wide) are still excluded.
"""

from __future__ import annotations

from dataclasses import replace
from uuid import UUID

import pytest

from orchestrator.application.rules.protected_paths import hits_payload
from orchestrator.application.rules.signals import FILES_KEY
from orchestrator.application.steps import agent_tail
from orchestrator.application.steps.context import RunEnvironment
from orchestrator.application.use_cases.signals import SignalEffectPorts, handle_signal
from orchestrator.domain.entities.gate_record import GateRecord
from orchestrator.domain.ids import new_id
from orchestrator.domain.ports.git import Change
from orchestrator.domain.values import Signal, StepResult
from orchestrator.infrastructure.db import environment as reader
from orchestrator.infrastructure.db.environment import read_run_environment
from tests.unit.application.steps.agent_fixtures import an_attempt
from tests.unit.application.test_consult_apply import apply
from tests.unit.application.test_consult_review_apply import an_acceptance, an_accepting_world
from tests.unit.application.writer_fixtures import EPIC_PLAN, World, a_world
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.process import FakeProcessRunner
from tests.unit.step_fixtures import a_context
from tests.unit.test_run_environment_reader import a_project, a_repository

TEST_FILE = "tests/a.py"
AGENTS = "AGENTS.md"
ANCHORS = frozenset({TEST_FILE, AGENTS})
START_SHA = "1" * 40
END_SHA = "2" * 40

STORY_0_BUILD = "stories[0].build"
STORY_0_COMMIT_GUARD = "stories[0].commit-guard"
STORY_1_BUILD = "stories[1].build"
ROOT_BASELINE = "baseline"
ROOT_PUSH = "push"


class _Answering:
    def __init__(self, answer: object) -> None:
        self.answer = answer

    def get(self, _id: UUID) -> object:
        return self.answer


def environment_of(world: World, monkeypatch: pytest.MonkeyPatch) -> RunEnvironment:
    """The stored Run's environment, as the walker reads it before a row runs."""
    run = world.stored_run()
    project = a_project()
    repository = a_repository(project.id)
    monkeypatch.setattr(reader, "SQLAlchemyRunRepository", lambda _s: _Answering(run))
    monkeypatch.setattr(reader, "SQLAlchemyProjectRepository", lambda _s: _Answering(project))
    monkeypatch.setattr(reader, "SQLAlchemyRepositoryRepository", lambda _s: _Answering(repository))

    class _Session:
        def close(self) -> None: ...

    env = read_run_environment(_Session, "6.11.0", run.id)  # type: ignore[arg-type]
    assert env is not None
    return replace(env, anchors=ANCHORS)


def check(
    world: World, monkeypatch: pytest.MonkeyPatch, path: str, touched: str
) -> StepResult | None:
    """AD-17 over an attempt of row `path` whose range modified `touched`."""
    row = world.row(path).model_copy(update={"status": "running"})
    git = FakeGit(status=[""], diff_changes=[(Change(path=touched, kind="modified"),)])
    ctx = a_context(row, env=environment_of(world, monkeypatch), git=git)
    attempt = an_attempt(row, 1, start_sha=START_SHA, end_sha=END_SHA)
    return agent_tail.protected(ctx, attempt, "story done")


def parks_on(result: StepResult | None, path: str) -> bool:
    return (
        result is not None
        and result.park is not None
        and result.park.kind == "protected_path"
        and path in (result.reason or "")
    )


def operator_accepts(path: str, files: tuple[str, ...]) -> World:
    """A Run parked `protected_path` on row `path`, then the Operator's `continue` with files."""
    reason = f"protected path modified: {', '.join(files)}"
    world = a_world(
        "needs_you",
        EPIC_PLAN,
        {path: "error"},
        park_kind="protected_path",
        park_path=path,
        park_reason=reason,
    )
    world.ports.records.add(
        GateRecord(
            id=new_id(),
            run_id=world.run.id,
            at=world.clock.now(),
            path=path,
            event="protected_path",
            actor="machine",
            text=reason,
            payload=hits_payload(tuple(Change(path=f, kind="modified") for f in files)),
        )
    )
    ports = SignalEffectPorts(
        signal=world.signal_ports,
        git=FakeGit(),
        process=FakeProcessRunner(),
        work_dir="/work",
        read_environment=lambda _run_id: None,
    )
    handle_signal(ports, world.run.id, Signal(kind="continue", payload={FILES_KEY: list(files)}))
    return world


# ── the defect: an accept reaches past the frame that earned it ─────────────


def test_an_accept_in_one_story_frame_does_not_exempt_the_file_in_the_next_story_frame(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = operator_accepts(STORY_0_BUILD, (TEST_FILE,))

    result = check(world, monkeypatch, STORY_1_BUILD, TEST_FILE)

    assert parks_on(result, TEST_FILE)


def test_an_accept_outside_any_loop_does_not_exempt_the_file_inside_a_story_frame(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = operator_accepts(ROOT_BASELINE, (AGENTS,))

    result = check(world, monkeypatch, STORY_0_BUILD, AGENTS)

    assert parks_on(result, AGENTS)


def test_a_senior_accept_in_one_story_frame_does_not_exempt_the_file_in_the_next_story_frame(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = an_accepting_world()
    apply(world, an_acceptance((TEST_FILE,)))

    result = check(world, monkeypatch, STORY_1_BUILD, TEST_FILE)

    assert parks_on(result, TEST_FILE)


# ── guards: what an accept still covers ─────────────────────────────────────


def test_an_accept_still_exempts_the_file_at_a_later_row_of_the_same_story_frame(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = operator_accepts(STORY_0_BUILD, (TEST_FILE,))

    assert check(world, monkeypatch, STORY_0_COMMIT_GUARD, TEST_FILE) is None


def test_a_senior_accept_still_exempts_the_file_in_its_own_story_frame(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = an_accepting_world()
    apply(world, an_acceptance((TEST_FILE,)))

    assert check(world, monkeypatch, STORY_0_COMMIT_GUARD, TEST_FILE) is None


def test_an_accept_outside_any_loop_still_exempts_the_file_at_a_later_row_outside_any_loop(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = operator_accepts(ROOT_BASELINE, (AGENTS,))

    assert check(world, monkeypatch, ROOT_PUSH, AGENTS) is None


@pytest.mark.parametrize("path", [STORY_0_BUILD, STORY_1_BUILD, ROOT_PUSH])
def test_a_list_recorded_before_the_fix_is_read_as_run_wide(
    monkeypatch: pytest.MonkeyPatch, path: str
) -> None:
    world = a_world("running", EPIC_PLAN, accepted_paths=(TEST_FILE,))

    assert check(world, monkeypatch, path, TEST_FILE) is None


def test_an_unaccepted_anchor_parks_in_any_frame(monkeypatch: pytest.MonkeyPatch) -> None:
    world = a_world("running", EPIC_PLAN)

    assert parks_on(check(world, monkeypatch, STORY_1_BUILD, TEST_FILE), TEST_FILE)
