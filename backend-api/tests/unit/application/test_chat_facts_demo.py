"""`jobs/chat_facts.py` for the 2026-12-18 chat demo (owner approval, 2026-12-17/18): the stop's
working branch, and the question shown without the `## Auto Run Result` heading that the
park reason carries. The stored park reason is not changed."""

from __future__ import annotations

from orchestrator.application.jobs.chat_facts import stop_facts, working_branch
from orchestrator.domain.values import Worktree
from tests.unit.fakes.chat_world import World, a_row

STORY = "epics[1].stories[0]"
SECTION = "## Auto Run Result\n\nBlocked: which schema?\nDetails here."


def a_worktree(branch: str, path: str) -> Worktree:
    return Worktree(branch=branch, path=path, created_branch=True, pushed=False)


# ── the question ─────────────────────────────────────────────────────────────────────────


def test_the_question_drops_the_auto_run_result_heading() -> None:
    world = World()
    run = world.add_run(park_reason=SECTION)

    facts = stop_facts(world.chat_ports(), run, None)

    assert facts.question == "Blocked: which schema?\nDetails here."
    assert world.runs.runs[run.id].park_reason == SECTION


def test_a_heading_alone_leaves_no_question() -> None:
    world = World()
    run = world.add_run(park_reason="## Auto Run Result\n")

    assert stop_facts(world.chat_ports(), run, None).question is None


def test_a_question_without_the_heading_is_shown_as_it_is() -> None:
    world = World()
    run = world.add_run(park_reason="Which schema?\n## Auto Run Result")

    assert stop_facts(world.chat_ports(), run, None).question == (
        "Which schema?\n## Auto Run Result"
    )


# ── the branch ───────────────────────────────────────────────────────────────────────────


def test_the_branch_is_the_current_worktrees() -> None:
    world = World()
    run = world.add_run(
        worktrees=(a_worktree("feat/a", "/w/a"), a_worktree("feat/b", "/w/b")),
        worktree_path="/w/b",
    )

    assert stop_facts(world.chat_ports(), run, None).branch == "feat/b"


def test_with_no_current_worktree_the_branch_is_the_planned_worktree_rows() -> None:
    world = World()
    run = world.add_run(worktrees=(a_worktree("feat/old", "/w/old"),), worktree_path=None)
    rows = [
        a_row(run.id, 1, f"{STORY}.build"),
        a_row(run.id, 2, "epics[1].worktree", kind="git.worktree", with_resolved={}),
        a_row(
            run.id, 3, "epics[1].open", kind="git.worktree", with_resolved={"branch": "feat/x-2"}
        ),
    ]

    assert working_branch(run, rows) == "feat/x-2"


def test_no_worktree_and_no_planned_branch_is_no_branch() -> None:
    world = World()
    run = world.add_run()

    assert working_branch(run, [a_row(run.id, 1, f"{STORY}.build")]) == ""
