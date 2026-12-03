"""A `spec-gate` row routes only on a result file its own attempt wrote (issue #48).

The gate's result file is committed on the branch, so it is in the worktree when the row
dispatches again: in a later round's Run, on the Template's own `retry`, on an Operator's
*Retry* (restart or session). An attempt that then writes nothing must not be read as the
old verdict; it takes the route a missing file takes, `no story file`.
"""

from __future__ import annotations

from dataclasses import dataclass, replace
from typing import Any

from orchestrator.application.rules import routing
from orchestrator.application.rules.signals import ANSWER_KEY as SIGNAL_ANSWER_KEY
from orchestrator.application.steps.agent import AgentExecutor
from orchestrator.application.steps.context import StepContext
from orchestrator.application.templates.agent_row import EXPECT_KEY, RETRY_KEY
from orchestrator.domain.entities.attempt import Attempt
from orchestrator.domain.entities.gate_record import GateRecord
from orchestrator.domain.ports.harness import HarnessResult
from orchestrator.domain.values import StepResult
from tests.unit.application.steps.agent_fixtures import (
    HEAD_SHA,
    SPEC_FOLDER,
    World,
    a_gate_record,
    a_world,
    an_agent_row,
    an_attempt,
    resolved,
)
from tests.unit.application.steps.agent_tail_fixtures import (
    END_SHA,
    LOG_PATH,
    SESSION_ID,
    STORY_GLOB,
    STORY_PATH,
    a_story,
)
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.harness import FakeHarness

GATE = f"{SPEC_FOLDER}/spec-gate-result.md"
ARCHIVED = f"{SPEC_FOLDER}/.answers/4-1-attempt-1.md"
PREVIOUS_SESSION = "s-previous"
GATE_ROLE = "spec-gate"

EXPECT = {
    "files": [GATE],
    "status_in": [],
    "success": ["pass", "fail"],
    "blocked": ["blocked"],
    "checkpoint": [],
    "misconfigured_when": [],
}
RETRY = {"max": 2, "prompt": "Write the gate result last.", "resume_session": True}


def gate_text(word: str, condition: str | None = None) -> str:
    lines = ["---", f"status: {word}", "---", "", "## Auto Run Result", "", f"Status: {word}"]
    if condition is not None:
        lines.append(f"Blocking condition: {condition}")
    return "\n".join([*lines, ""])


@dataclass
class Gate:
    world: World
    ctx: StepContext

    def run(self) -> StepResult:
        return AgentExecutor().execute(self.ctx)


def a_previous(**over: Any) -> Attempt:
    """The attempt before this one; it came back (`end_sha`), so it is no orphan."""
    fields: dict[str, Any] = {
        "status": "error",
        "session_id": PREVIOUS_SESSION,
        "start_sha": HEAD_SHA,
        "end_sha": HEAD_SHA,
    }
    fields.update(over)
    return an_attempt(an_agent_row(), 1, **fields)


def a_gate(  # noqa: PLR0913 — one keyword per fact of the dispatch, each optional
    *,
    files: dict[str, str] | None = None,
    role: str = GATE_ROLE,
    expect: dict[str, Any] | None = None,
    previous: Attempt | None = None,
    resume: GateRecord | None = None,
    status: list[Any] | None = None,
    writes: dict[str, str] | None = None,
    with_retry: bool = False,
) -> Gate:
    """A gate row whose worktree holds `files`; the agent writes `writes` and exits 0."""
    holder: list[World] = []

    def agent_writes() -> None:
        for path, text in (writes or {}).items():
            holder[0].workspace.write(path, text)

    harness = FakeHarness(on_wait=agent_writes, on_resume=agent_writes)
    harness.results.append(HarnessResult(session_id=SESSION_ID, exit_code=0, log_path=LOG_PATH))
    contract: dict[str, Any] = {EXPECT_KEY: expect if expect is not None else dict(EXPECT)}
    if with_retry:
        contract[RETRY_KEY] = dict(RETRY)
    world = a_world(
        with_resolved=resolved(**contract),
        files=files if files is not None else {GATE: gate_text("pass")},
        git=FakeGit(status=status or [""], head_sha=[HEAD_SHA, END_SHA]),
        harness=harness,
        previous=previous,
        resume=resume,
    )
    holder.append(world)
    row = world.row.model_copy(update={"role": role})
    return Gate(world=world, ctx=replace(world.ctx, row=row))


def assert_not_routed_on_the_old_file(result: StepResult) -> None:
    assert result.status == "error"
    assert result.verdict is None
    assert result.park is not None
    assert result.park.kind == "misconfigured"
    assert result.reason == routing.NO_STORY_FILE


def operator_retry(mode: str) -> GateRecord:
    return a_gate_record(an_agent_row(), "retry", {"mode": mode})


# ── every path that dispatches the gate again ───────────────────────────────────────────


def test_a_later_rounds_gate_that_writes_nothing_is_not_read_as_the_earlier_pass() -> None:
    """A new Run on the same branch: the earlier round's committed `pass` is in the tree."""
    gate = a_gate()

    assert_not_routed_on_the_old_file(gate.run())


def test_the_templates_own_retry_does_not_route_on_the_earlier_attempts_pass() -> None:
    gate = a_gate(previous=a_previous(), with_retry=True)

    assert_not_routed_on_the_old_file(gate.run())


def test_an_operator_restart_does_not_route_on_the_earlier_attempts_pass() -> None:
    gate = a_gate(previous=a_previous(), resume=operator_retry("restart"))

    assert_not_routed_on_the_old_file(gate.run())


def test_an_operator_session_retry_does_not_route_on_the_earlier_attempts_pass() -> None:
    gate = a_gate(previous=a_previous(), resume=operator_retry("session"))

    result = gate.run()

    assert gate.world.harness.called("resume")
    assert_not_routed_on_the_old_file(result)


def test_a_restart_after_a_killed_attempt_does_not_route_on_what_it_left() -> None:
    """A dead backend's orphan: its file is swept into the WIP commit, then cleared."""
    orphan = a_previous(status="running", end_sha=None, pgid=77)
    gate = a_gate(previous=orphan, status=[f"?? {GATE}\n", ""])

    assert_not_routed_on_the_old_file(gate.run())


# ── what the clearing is, and what it leaves alone ──────────────────────────────────────


def test_the_result_file_is_gone_before_the_harness_starts_and_its_removal_is_committed() -> None:
    """The orchestrator's own write, behind `start_sha` like the Answer archive (AD-17)."""
    seen: list[str | None] = []
    gate = a_gate(status=["", f" D {GATE}\n"])
    gate.world.harness.on_wait = lambda: seen.append(gate.world.workspace.read(GATE))

    gate.run()

    assert seen == [None]
    assert any(pathspec == GATE for _tree, pathspec in gate.world.git.called("stage"))
    assert gate.world.git.called("commit")


def test_a_never_tracked_result_file_is_removed_but_not_staged() -> None:
    """`git add -A -- {gone, untracked}` exits 128; there is nothing in any tree to stage."""
    gate = a_gate(status=[f"?? {GATE}\n"])

    gate.run()

    assert gate.world.workspace.read(GATE) is None
    assert all(pathspec != GATE for _tree, pathspec in gate.world.git.called("stage"))


def test_a_result_the_attempt_writes_itself_routes_with_its_verdict() -> None:
    gate = a_gate(writes={GATE: gate_text("fail")})

    result = gate.run()

    assert result.status == "done"
    assert result.verdict is not None
    assert result.verdict.word == "fail"


def test_a_result_rewritten_with_the_same_words_still_counts() -> None:
    gate = a_gate(writes={GATE: gate_text("pass")})

    result = gate.run()

    assert result.status == "done"
    assert result.verdict is not None
    assert result.verdict.word == "pass"


def test_an_answer_still_archives_the_blocked_result_and_quotes_its_condition() -> None:
    blocked = {GATE: gate_text("blocked", condition="which owner signs off")}
    answer = a_gate_record(an_agent_row(), "answer", {SIGNAL_ANSWER_KEY: "the tech lead"})
    gate = a_gate(files=blocked, previous=a_previous(status="blocked"), resume=answer)

    result = gate.run()

    assert gate.world.workspace.read(ARCHIVED) is not None
    assert "which owner signs off" in gate.world.harness.called("start")[0]["prompt"]
    assert_not_routed_on_the_old_file(result)


def test_a_row_that_is_not_the_gate_keeps_its_file() -> None:
    gate = a_gate(role="plan")

    gate.run()

    assert gate.world.workspace.read(GATE) is not None


def test_a_gate_with_no_declared_files_never_clears_the_story_files_its_fallback_glob_finds() -> (
    None
):
    """FR-16's fallback glob matches Story files, which are inputs, not this row's result."""
    expect = {**EXPECT, "files": []}
    gate = a_gate(files={STORY_PATH: a_story("done")}, expect=expect)

    gate.run()

    assert gate.world.workspace.read(STORY_PATH) is not None
    assert STORY_GLOB in gate.world.workspace.globbed


def test_a_gate_with_no_result_contract_removes_nothing() -> None:
    gate = a_gate()
    bare = {key: value for key, value in gate.ctx.with_resolved.items() if key != EXPECT_KEY}
    row = gate.ctx.row.model_copy(update={"with_resolved": bare})
    ctx = replace(gate.ctx, with_resolved=bare, row=row)

    AgentExecutor().execute(ctx)

    assert gate.world.workspace.read(GATE) is not None
