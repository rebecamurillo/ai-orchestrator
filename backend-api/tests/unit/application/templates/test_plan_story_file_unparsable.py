"""A done story file whose frontmatter fence holds YAML that does not load is a plan refusal.

Issue #49 (analysis 2026-12-29): `story_done` read such a file as "not done", so a finished
Story was planned for a full rebuild and pre-flight showed only `unknown` on a warning line.
The plan refuses it instead, naming the Story, the file and the line inside the file, the same
way it refuses two files for one Story.
"""

from __future__ import annotations

import pytest

from orchestrator.application.templates import plan_model
from orchestrator.application.templates.lists import story_done
from orchestrator.application.templates.plan_model import FINDING_REASONS, PlanError
from orchestrator.application.templates.reader import PlanReader
from orchestrator.application.templates.rows import Frame
from tests.unit.application.templates import plan_fixtures as fixtures
from tests.unit.fakes.git import FakeGit

REF = fixtures.BASE_SHA
LINE = 27
DIRECTORY = "docs/epic-1/stories"
STORY_PATH = f"{DIRECTORY}/3-a.md"

#: `status: done` on line 2, and an unquoted `: ` inside a value on line 4 of the file.
UNPARSABLE_DONE = "---\nstatus: done\ndeferred:\n  - evidence: a: b\n---\n\n# A story\n"
FAILING_FILE_LINE = 4


def frame() -> Frame:
    return Frame(
        prefix="",
        labels=(),
        ref=REF,
        scope={},
        template=fixtures.parsed("epic"),
        branch=None,
    )


def reader(git: FakeGit) -> PlanReader:
    return PlanReader(git, base=fixtures.BASE, url=fixtures.REPOSITORY.url)


def listing_git(files: dict[str, str]) -> FakeGit:
    return FakeGit(
        files={(REF, path): text for path, text in files.items()},
        listings={(REF, DIRECTORY): list(files)},
    )


def test_a_story_file_whose_frontmatter_does_not_load_is_a_plan_error_naming_file_and_line() -> (
    None
):
    git = listing_git({STORY_PATH: UNPARSABLE_DONE})

    with pytest.raises(PlanError) as raised:
        story_done(reader(git), frame(), DIRECTORY, "3", LINE)

    error = raised.value
    assert error.reason == getattr(plan_model, "STORY_FILE_FRONTMATTER_UNPARSABLE", None)
    assert error.reason in FINDING_REASONS
    assert error.item is not None
    assert error.item.startswith("3")
    assert STORY_PATH in error.item
    assert f"line {FAILING_FILE_LINE}" in error.item
    assert error.file == STORY_PATH
    assert error.line == LINE
    assert error.template == fixtures.parsed("epic").name
