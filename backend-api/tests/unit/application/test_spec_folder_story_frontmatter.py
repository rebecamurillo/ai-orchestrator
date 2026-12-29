"""`check_spec_folder` reports a story file whose frontmatter does not load, as the plan does.

Issue #49 (analysis 2026-12-29), AD-35: the spec-folder rule and the plan's refusal are one
rule, so `POST /spec-folders/validate` and `story_done` name the same defect for the same file.
"""

from __future__ import annotations

import pytest

from orchestrator.application import findings
from orchestrator.application.spec_folder import check_spec_folder
from orchestrator.application.templates import plan_model
from orchestrator.application.templates.lists import story_done
from orchestrator.application.templates.plan_model import PlanError
from orchestrator.application.templates.reader import PlanReader
from orchestrator.application.templates.rows import Frame
from tests.unit.application.templates import plan_fixtures as fixtures
from tests.unit.fakes.git import FakeGit

EPICS = "epics.yaml"
STORIES = "e1/stories.yaml"
SPEC = "e1/SPEC.md"
STORY_PATH = "e1/stories/1-first.md"
EPICS_TEXT = "- {id: e1, title: One, branch: feat/e1, spec_folder: e1}\n"
UNPARSABLE_DONE = "---\nstatus: done\ndeferred:\n  - evidence: a: b\n---\n\n# A story\n"
LINE = 27


def stories_text(*ids: str) -> str:
    return "".join(f'- {{id: "{i}", title: T{i}, description: d}}\n' for i in ids)


def files() -> dict[str, str]:
    return {
        EPICS: EPICS_TEXT,
        STORIES: stories_text("1", "2"),
        SPEC: "# spec\n",
        STORY_PATH: UNPARSABLE_DONE,
        "e1/stories/2-second.md": "x",
    }


def expected_reason() -> str | None:
    return getattr(plan_model, "STORY_FILE_FRONTMATTER_UNPARSABLE", None)


def test_a_story_file_whose_frontmatter_does_not_load_is_a_spec_folder_finding() -> None:
    found = check_spec_folder(files())

    assert [(e.reason, e.file) for e in found] == [(expected_reason(), STORY_PATH)]
    assert expected_reason() is not None


def test_the_spec_folder_check_and_the_plan_report_the_same_story_file_defect() -> None:
    git = FakeGit(
        files={(fixtures.BASE_SHA, STORY_PATH): UNPARSABLE_DONE},
        listings={(fixtures.BASE_SHA, "e1/stories"): [STORY_PATH]},
    )
    frame = Frame(
        prefix="",
        labels=(),
        ref=fixtures.BASE_SHA,
        scope={},
        template=fixtures.parsed("epic"),
        branch=None,
    )
    reader = PlanReader(git, base=fixtures.BASE, url=fixtures.REPOSITORY.url)

    with pytest.raises(PlanError) as raised:
        story_done(reader, frame, "e1/stories", "1", LINE)
    found = check_spec_folder(files())

    assert [findings.code_for(e.reason) for e in found] == [findings.code_for(raised.value.reason)]
    assert findings.code_for(raised.value.reason) == "spec-story-file-frontmatter-does-not-load"
    assert found[0].file == raised.value.file == STORY_PATH
