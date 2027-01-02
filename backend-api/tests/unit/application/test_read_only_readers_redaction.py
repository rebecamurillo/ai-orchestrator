"""The read-only readers of agent-written text redact at read (issue #170 item 3; AD-34, AD-5).

The step detail's `## Auto Run Result`, the by-epic Story diff and the trajectory export serve
text the agent wrote, so each passes it through the `TextRedactor` the composition root
builds (the Run's Project values and the instance credentials), as the log readers do since
#162. The export also covers a row stored before the trajectory was redacted at write.
"""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path
from uuid import UUID

from orchestrator.application.use_cases.run_files_by_epic import story_diff
from orchestrator.application.use_cases.step_detail import _extract_result
from orchestrator.application.use_cases.trajectory_export import (
    TrajectoryExportPorts,
    prepare_export,
)
from orchestrator.domain.ids import new_id
from orchestrator.domain.redaction import REDACTION, redact_all
from tests.unit.application.test_run_files_by_epic import RANGE, Rig
from tests.unit.application.test_run_step_drawer import WORKTREE, A, B
from tests.unit.application.test_trajectory_export import a_project, a_trajectory
from tests.unit.fakes.clock import FakeClock
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.git_history import FakeGitHistory
from tests.unit.fakes.projects import FakeProjectRepository
from tests.unit.fakes.trajectories import FakeTrajectoryRepository

VALUE = "s3cr3t-value"
END_SHA = "e" * 40
SPEC = "specs/x"
STORY = f"{SPEC}/stories/1-1-a.md"
STORY_TEXT = f"# Story\n\n## Auto Run Result\n\nStatus: done\nused {VALUE}\n\n## Notes\n"


def redactor_for(run_id: UUID):  # type: ignore[no-untyped-def]
    def redact(asked: UUID, text: str) -> str:
        return redact_all(text, (VALUE,)) if asked == run_id else text

    return redact


def _result(redact):  # type: ignore[no-untyped-def]
    git = FakeGit(
        listings={(END_SHA, f"{SPEC}/stories"): [STORY]}, files={(END_SHA, STORY): STORY_TEXT}
    )
    return _extract_result(git, Path("/work/wt"), END_SHA, SPEC, "1-1", redact=redact)


def test_the_auto_run_result_section_is_redacted_at_read() -> None:
    result = _result(lambda text: redact_all(text, (VALUE,)))

    assert result == f"Status: done\nused {REDACTION}"


def test_the_auto_run_result_without_a_redactor_is_served_as_written() -> None:
    assert _result(None) == f"Status: done\nused {VALUE}"


def test_a_missing_section_is_never_passed_to_the_redactor() -> None:
    def refuse(_text: str) -> str:
        raise AssertionError("nothing to redact")

    git = FakeGit(listings={(END_SHA, f"{SPEC}/stories"): [STORY]}, files={(END_SHA, STORY): ""})

    assert _extract_result(git, Path("/work/wt"), END_SHA, SPEC, "1-1", redact=refuse) is None


def test_the_story_diff_is_redacted_with_the_runs_values() -> None:
    rig = Rig(attempts=RANGE)
    history = FakeGitHistory(diffs={(WORKTREE, A, B, "src/a.py"): f"+token = {VALUE}\n"})
    ports = replace(rig.ports, history=history, redact=redactor_for(rig.run.id))

    diff = story_diff(ports, rig.run.id, 0, "1", "src/a.py")

    assert VALUE not in diff.diff
    assert diff.diff == f"+token = {REDACTION}\n"


def test_the_story_diff_without_a_redactor_is_served_as_git_returns_it() -> None:
    rig = Rig(attempts=RANGE)

    assert rig.diff().diff == "THE DIFF"


def test_the_export_redacts_a_row_stored_before_the_fix() -> None:
    project = a_project()
    run_id = new_id()
    stored = a_trajectory(project_id=project.id, run_id=run_id, story_file=f"key {VALUE}\n")
    other = a_trajectory(project_id=project.id, story_file=f"key {VALUE}\n")
    ports = TrajectoryExportPorts(
        projects=FakeProjectRepository([project]),
        trajectories=FakeTrajectoryRepository([stored, other]),
        clock=FakeClock(),
        redact=redactor_for(run_id),
    )

    _name, rows = prepare_export(ports, project.id)

    by_run = {row.run_id: row.story_file for row in rows}
    assert by_run[run_id] == f"key {REDACTION}\n"
    assert by_run[other.run_id] == f"key {VALUE}\n"


def test_the_export_without_a_redactor_returns_the_stored_rows() -> None:
    project = a_project()
    stored = a_trajectory(project_id=project.id, story_file=f"key {VALUE}\n")
    ports = TrajectoryExportPorts(
        projects=FakeProjectRepository([project]),
        trajectories=FakeTrajectoryRepository([stored]),
        clock=FakeClock(),
    )

    assert prepare_export(ports, project.id)[1] == [stored]
