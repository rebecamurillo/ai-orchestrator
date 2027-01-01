"""A senior's `approved_files` naming an existing file outside the frozen set (issue #71,
Operator decision 2027-01-01, hard rule 1 and AD-17 unchanged): an existing file inside the
Run's working directory is approved whether or not it is frozen, and carried to the agent as
a frozen one is. Still refused: a missing file (a directory is not a file), a path outside the
working directory, and the anchors and the architecture spine."""

from __future__ import annotations

import pytest

from orchestrator.domain.values import Consult
from tests.unit.application.consult_fixtures import QUESTION, a_consult_world
from tests.unit.application.steps.agent_fixtures import ROW_PATH, World
from tests.unit.application.test_consult_approval_run import (
    ANCHORS,
    a_hub_world,
    approving,
    run,
    with_anchors,
)

SPINE = "_bmad-output/architecture/ARCHITECTURE-SPINE.md"


def with_files(world: World, *paths: str) -> World:
    for path in paths:
        world.workspace.write(path, "def test_it() -> None: ...\n")
    return world


def approves(world: World, files: tuple[str, ...]) -> None:
    result = run(world)

    assert result.park is None
    assert result.consult is not None
    assert result.consult.outcome == "answer"
    assert result.consult.approved_files == files
    assert result.consult.reason == "story AC 3"


def refuses(world: World, why: str) -> None:
    result = run(world)

    reason = f"{QUESTION} · consult failed: {why}"
    assert result.status == "blocked"
    assert result.reason == reason
    assert result.park is not None
    assert (result.park.kind, result.park.reason, result.park.path) == ("blocked", reason, ROW_PATH)
    assert result.consult == Consult(kind="blocked", question=QUESTION, outcome="failed")


# ── accepted ─────────────────────────────────────────────────────────────────


def test_an_existing_file_outside_the_frozen_set_is_approved() -> None:
    world = with_anchors(
        a_consult_world(decision=approving("[tests/old.py]", reason="story AC 3")),
        frozenset({"tests/a.py"}),
    )

    approves(with_files(world, "tests/old.py"), ("tests/old.py",))


def test_an_existing_file_is_approved_when_the_frozen_set_is_empty() -> None:
    """The #97 shape: a registration with no `test_globs` freezes no test file."""
    world = with_anchors(
        a_consult_world(decision=approving("[tests/old.py]", reason="story AC 3")),
        frozenset(),
    )

    approves(with_files(world, "tests/old.py"), ("tests/old.py",))


def test_a_frozen_and_an_unfrozen_existing_file_are_both_carried_in_order() -> None:
    world = with_anchors(
        a_consult_world(decision=approving("[tests/a.py, tests/old.py]", reason="story AC 3")),
        frozenset({"tests/a.py"}),
    )

    approves(with_files(world, "tests/old.py"), ("tests/a.py", "tests/old.py"))


def test_a_hub_row_approves_an_existing_unfrozen_file_in_its_workdir() -> None:
    world = a_hub_world(approving("[repos/member/tests/old.py]", reason="story AC 3"))

    approves(with_files(world, "repos/member/tests/old.py"), ("repos/member/tests/old.py",))


# ── still refused ────────────────────────────────────────────────────────────


def test_a_missing_file_is_never_approved() -> None:
    world = with_anchors(a_consult_world(decision=approving("[tests/new.py]")))

    refuses(world, "approved file does not exist: tests/new.py")


def test_one_missing_file_fails_the_whole_consult() -> None:
    world = with_anchors(
        a_consult_world(decision=approving("[tests/a.py, tests/old.py, tests/new.py]"))
    )

    refuses(with_files(world, "tests/old.py"), "approved file does not exist: tests/new.py")


def test_a_directory_is_not_an_existing_file() -> None:
    world = with_anchors(a_consult_world(decision=approving("[tests/sub]")))

    refuses(with_files(world, "tests/sub/old.py"), "approved file does not exist: tests/sub")


def test_a_hub_row_refuses_a_path_outside_its_workdir() -> None:
    refuses(
        a_hub_world(approving("[tests/a.py]")),
        "approved file is outside the working directory: tests/a.py",
    )


@pytest.mark.parametrize("path", ["../x/tests/a.py", "/etc/tests/a.py"])
def test_a_path_leaving_the_worktree_is_outside_the_working_directory(path: str) -> None:
    world = with_anchors(a_consult_world(decision=approving(f"[{path}]")), ANCHORS)

    refuses(world, f"approved file is outside the working directory: {path}")


def test_the_architecture_spine_is_never_approved_even_when_it_exists() -> None:
    world = with_anchors(a_consult_world(decision=approving(f"[{SPINE}]", reason="story AC 3")))

    refuses(with_files(world, SPINE), f"approved file is an anchor: {SPINE}")
