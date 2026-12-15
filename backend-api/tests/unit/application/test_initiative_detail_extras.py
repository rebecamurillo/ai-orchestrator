"""The header and the lists of the initiative detail (story 6, epic 7; AC1, AC2, AC6, AC7)."""

from __future__ import annotations

import pytest

from orchestrator.application.use_cases import initiative_detail_extras as extras
from orchestrator.application.use_cases.initiative_views import (
    InitiativeReadPorts,
    _files_ports,
    _load,
)
from orchestrator.domain.entities.initiative import FrozenSequence, FrozenWorkflow, Initiative
from orchestrator.domain.entities.run import Run
from orchestrator.domain.errors import NotFound
from orchestrator.domain.ids import new_id
from tests.unit.application.initiative_read_world import GATE, STATUS_MAP, WORKTREE, ReadWorld

SPEC_FOLDER = "specs/snake"


def loaded(world: ReadWorld, initiative: Initiative):  # type: ignore[no-untyped-def]
    return _load(world.ports, initiative)


def test_the_current_step_is_the_conversation_step_of_the_latest_run() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    run = world.parked_spec(initiative)

    assert extras.current_step(loaded(world, initiative), run) == "intake"


def test_the_current_step_is_the_merge_entry_when_its_run_is_the_latest() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    run = world.run(initiative, position=1)

    assert extras.current_step(loaded(world, initiative), run) == "merge"


def test_the_current_step_is_none_for_no_run_an_auto_run_or_a_stray_position() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    assert extras.current_step(loaded(world, initiative), None) is None

    build = world.run(initiative, position=2)
    assert extras.current_step(loaded(world, initiative), build) is None

    stray = world.run(initiative, position=9, minutes=5)
    assert extras.current_step(loaded(world, initiative), stray) is None


def test_owners_are_the_round_steps_of_the_latest_spec_run_in_order() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    world.run(initiative, inputs={"round_steps": "old"})
    world.run(initiative, initiative_round=2, minutes=5, inputs={"round_steps": "ux, tech"})

    assert extras.owners(loaded(world, initiative)) == ["ux", "tech"]


def test_no_owners_without_round_steps_a_spec_run_or_a_spec_workflow() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    assert extras.owners(loaded(world, initiative)) == []

    world.run(initiative)
    assert extras.owners(loaded(world, initiative)) == []

    auto_only = FrozenSequence(
        package="p",
        sha="x",
        workflows=(
            FrozenWorkflow(
                workflow="build",
                template="p/build",
                version=1,
                type="auto",
                shown_as="workflow",
                steps=(),
            ),
        ),
        gate=GATE,
        status_map=STATUS_MAP,
    )
    other = world.initiative(slug="other", sequence=auto_only)
    assert extras.owners(loaded(world, other)) == []


def test_sessions_list_every_run_and_step_session_in_creation_order() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    first = world.run(initiative, minutes=0, status="done")
    second = world.run(
        initiative, initiative_round=2, minutes=10, status="needs_you", senior_session=True
    )
    first_row = world.row(first, 1, status="done")
    second_row = world.row(second, 1, status="checkpoint")
    one = world.session_start(first, first_row, 1, harness="claude", model="m1")
    two = world.session_start(second, second_row, 11, harness="claude", model="m2")
    world.session_start(second, second_row, 12, scope="run")
    gate_row = world.row(second, 2, kind="agent", with_resolved={})
    odd = world.session_start(second, gate_row, 13)
    stray = world.session_start(second, second_row, 14)
    del stray

    entries = extras.sessions(loaded(world, initiative))

    assert [(e.kind, e.id, e.workflow, e.step, e.round, e.state) for e in entries] == [
        ("run", first.id, "spec", None, 1, "done"),
        ("session", one.id, "spec", "intake", 1, "closed"),
        ("run", second.id, "spec", None, 2, "needs_you"),
        ("session", two.id, "spec", "intake", 2, "closed"),
        ("session", odd.id, "spec", "spec", 2, "closed"),
        ("session", entries[-1].id, "spec", "intake", 2, "open"),
    ]


def test_a_stray_run_has_no_workflow_name_and_sessions_need_the_records_port() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    run = world.run(initiative, position=9)
    data = loaded(world, initiative)

    (entry,) = extras.sessions(data)
    assert (entry.workflow, entry.id) == ("", run.id)

    bare = InitiativeReadPorts(**{**world.ports.__dict__, "records": None})
    assert _load(bare, initiative).records == {}


def test_the_auto_files_are_the_story_then_epic_files_in_first_seen_order() -> None:
    # Revised for the owner's option 1, 2026-12-15 (epic 4 story 1, park 10): the auto files
    # now also carry each epic's `EPIC_FILES`, so `stories.yaml` follows the story file.
    world = ReadWorld()
    initiative = world.initiative()
    build = world.run(
        initiative, position=2, worktree_path=WORKTREE, inputs={"spec_folder": SPEC_FOLDER}
    )
    world.files[f"{SPEC_FOLDER}/stories.yaml"] = (
        "- {id: '1', title: One}\n- {id: '2', title: Two}\n"
    )
    world.files[f"{SPEC_FOLDER}/stories/1-one.md"] = "x"

    files = extras.auto_files(_files_ports(world.ports))
    assert files is not None

    assert [(f.path, f.run_id, f.epic, f.working) for f in files(build.id)] == [
        (f"{SPEC_FOLDER}/stories/1-one.md", build.id, 0, False),
        (f"{SPEC_FOLDER}/stories.yaml", build.id, 0, False),
    ]


INITIATIVE_FOLDER = "initiatives/snake"


def _two_epic_build(world: ReadWorld, initiative: Initiative, **overrides: object) -> Run:
    values: dict[str, object] = {
        "position": 2,
        "worktree_path": WORKTREE,
        "inputs": {"initiative_folder": INITIATIVE_FOLDER},
    }
    values.update(overrides)
    build = world.run(initiative, **values)  # type: ignore[arg-type]
    world.files[f"{INITIATIVE_FOLDER}/epics.yaml"] = (
        "- {spec_folder: epic-1-a, title: A}\n- {spec_folder: epic-2-b, title: B}\n"
    )
    world.files[f"{INITIATIVE_FOLDER}/intake.md"] = "x"
    world.files[f"{INITIATIVE_FOLDER}/.auto/intake-01-gate.md"] = "x"
    for slug, ids in (("epic-1-a", ("1.1", "1.2")), ("epic-2-b", ("2.1",))):
        folder = f"{INITIATIVE_FOLDER}/{slug}"
        world.files[f"{folder}/stories.yaml"] = "".join(f"- {{id: '{i}', title: T}}\n" for i in ids)
        world.files[f"{folder}/SPEC.md"] = "x"
        world.files[f"{folder}/RETROSPECTIVE.md"] = "x"
        world.files[f"{folder}/project-context.md"] = "x"
        world.files[f"{folder}/notes.md"] = "x"
        world.files[f"{folder}/stories/.auto/retro.md"] = "x"
        for i in ids:
            world.files[f"{folder}/stories/{i}-t.md"] = "x"
            world.files[f"{folder}/stories/.auto/{i}-01-plan.md"] = "x"
    return build


def test_the_auto_files_list_each_epic_s_stories_epic_files_context_and_working_files() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    build = _two_epic_build(world, initiative)
    files = extras.auto_files(_files_ports(world.ports))
    assert files is not None

    a, b = f"{INITIATIVE_FOLDER}/epic-1-a", f"{INITIATIVE_FOLDER}/epic-2-b"
    assert [(f.path, f.epic, f.working) for f in files(build.id)] == [
        (f"{a}/stories/1.1-t.md", 0, False),
        (f"{a}/stories/1.2-t.md", 0, False),
        (f"{a}/SPEC.md", 0, False),
        (f"{a}/stories.yaml", 0, False),
        (f"{a}/RETROSPECTIVE.md", 0, False),
        (f"{a}/project-context.md", 0, False),
        (f"{a}/stories/.auto/1.1-01-plan.md", 0, True),
        (f"{a}/stories/.auto/1.2-01-plan.md", 0, True),
        (f"{a}/stories/.auto/retro.md", 0, True),
        (f"{b}/stories/2.1-t.md", 1, False),
        (f"{b}/SPEC.md", 1, False),
        (f"{b}/stories.yaml", 1, False),
        (f"{b}/RETROSPECTIVE.md", 1, False),
        (f"{b}/project-context.md", 1, False),
        (f"{b}/stories/.auto/2.1-01-plan.md", 1, True),
        (f"{b}/stories/.auto/retro.md", 1, True),
    ]
    assert {f.run_id for f in files(build.id)} == {build.id}


def test_a_path_two_epics_name_is_listed_once_under_the_first() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    build = _two_epic_build(world, initiative)
    world.files[f"{INITIATIVE_FOLDER}/epics.yaml"] = (
        "- {spec_folder: epic-1-a, title: A}\n- {spec_folder: epic-1-a, title: Again}\n"
    )
    files = extras.auto_files(_files_ports(world.ports))
    assert files is not None

    listed = files(build.id)

    folder = f"{INITIATIVE_FOLDER}/epic-1-a"
    assert [f.path for f in listed] == [
        f"{folder}/stories/1.1-t.md",
        f"{folder}/stories/1.2-t.md",
        f"{folder}/SPEC.md",
        f"{folder}/stories.yaml",
        f"{folder}/RETROSPECTIVE.md",
        f"{folder}/project-context.md",
        f"{folder}/stories/.auto/1.1-01-plan.md",
        f"{folder}/stories/.auto/1.2-01-plan.md",
        f"{folder}/stories/.auto/retro.md",
    ]
    assert {f.epic for f in listed} == {0}


def test_a_path_escaping_the_worktree_or_the_run_s_folder_is_never_listed() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    build = _two_epic_build(world, initiative)
    escaping = f"{INITIATIVE_FOLDER}/epic-1-a/../../../etc/.auto/passwd"
    world.files[escaping] = "x"
    world.files["elsewhere/epic-1-a/.auto/x.md"] = "x"
    files = extras.auto_files(_files_ports(world.ports))
    assert files is not None

    paths = [f.path for f in files(build.id)]

    assert escaping not in paths
    assert all(p.startswith(f"{INITIATIVE_FOLDER}/epic-") for p in paths)


def test_a_run_with_no_worktree_lists_no_tree_file() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    files = extras.auto_files(_files_ports(world.ports))
    assert files is not None

    no_worktree = _two_epic_build(world, initiative, worktree_path=None)
    removed = _two_epic_build(world, initiative, initiative_round=2, worktrees_removed=True)

    assert files(no_worktree.id) == []
    assert files(removed.id) == []


def test_a_tree_the_run_s_folder_cannot_read_adds_nothing_beyond_files_by_epic() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    build = world.run(
        initiative, position=2, worktree_path=WORKTREE, inputs={"spec_folder": "../outside"}
    )
    files = extras.auto_files(_files_ports(world.ports))
    assert files is not None

    assert files(build.id) == []


def test_auto_files_of_an_unknown_run_is_not_found() -> None:
    files = extras.auto_files(_files_ports(ReadWorld().ports))
    assert files is not None

    with pytest.raises(NotFound):
        files(new_id())


def test_auto_files_is_absent_without_a_history_port() -> None:
    assert extras.auto_files(None) is None


def test_the_header_refs_name_the_project_and_the_hub() -> None:
    world = ReadWorld()
    initiative = world.initiative()

    project = extras.project_ref(world.projects, initiative)
    hub = extras.hub_ref(world.hub)

    assert (project.id, project.name) == (world.project.id, world.project.name)  # type: ignore[union-attr]
    assert (hub.id, hub.slug) == (world.hub.id, world.hub.slug)  # type: ignore[union-attr]
    assert extras.hub_ref(None) is None
    del world.projects.projects[world.project.id]
    assert extras.project_ref(world.projects, initiative) is None
