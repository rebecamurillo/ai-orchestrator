"""`run.frame_accepts` (issue #2, Operator triage 2026-12-25 and 2026-12-31; spine AD-17).

An accept is stored under the scope of the row it answered — the row's frame, or `""` outside
any loop — and every check asks only for its own scope plus the list recorded before the fix,
which stays Run-wide. The column round-trips as JSON lists, and the API's `accepted_paths`
is the de-duplicated union, so its shape does not change.
"""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal

from sqlalchemy.dialects.postgresql import JSONB

from orchestrator.api.schemas.run_views import RunDetailSummaryOut
from orchestrator.application.rules.protected_paths import (
    accepted_for,
    all_accepted,
    scope_of,
    with_accepts,
)
from orchestrator.application.steps.context import RunEnvironment
from orchestrator.domain.entities.run import Run
from orchestrator.domain.ids import new_id
from orchestrator.infrastructure.db import Base
from orchestrator.infrastructure.db.models.run import RunRow
from orchestrator.infrastructure.db.repositories import runs as runs_module

AT = datetime(2026, 12, 31, 9, 0, tzinfo=UTC)
STORY_0 = "epics[0].stories[0]"
STORY_1 = "epics[0].stories[1]"
EPIC_0 = "epics[0]"


def a_run(**overrides: object) -> Run:
    fields: dict[str, object] = {
        "id": new_id(),
        "project_id": new_id(),
        "repository_id": new_id(),
        "template_name": "story",
        "template_version": 1,
        "status": "running",
        "budget_usd": Decimal("10.000000"),
        "created_at": AT,
    }
    fields.update(overrides)
    return Run(**fields)  # type: ignore[arg-type]


def an_environment(**overrides: object) -> RunEnvironment:
    fields: dict[str, object] = {
        "run_id": new_id(),
        "project_slug": "acme",
        "repository_slug": "widgets",
        "repository_url": "https://example.invalid/widgets.git",
        "default_branch": "main",
        "bmad_version": "6.11.0",
        "spec_folder": None,
    }
    fields.update(overrides)
    return RunEnvironment(**fields)  # type: ignore[arg-type]


# ── the rule ────────────────────────────────────────────────────────────────


def test_a_row_outside_any_loop_has_the_empty_scope() -> None:
    assert scope_of(None) == ""
    assert scope_of(STORY_0) == STORY_0


def test_a_check_sees_the_legacy_list_and_its_own_scope_only() -> None:
    scoped = {STORY_0: ("tests/a.py",), "": ("AGENTS.md",), EPIC_0: ("docs/e.md",)}

    assert accepted_for(("old.py",), scoped, STORY_0) == ("old.py", "tests/a.py")
    assert accepted_for(("old.py",), scoped, STORY_1) == ("old.py",)
    assert accepted_for(("old.py",), scoped, None) == ("old.py", "AGENTS.md")
    assert accepted_for((), scoped, EPIC_0) == ("docs/e.md",)


def test_a_file_in_both_the_legacy_list_and_the_scope_is_named_once() -> None:
    assert accepted_for(("tests/a.py",), {STORY_0: ("tests/a.py",)}, STORY_0) == ("tests/a.py",)


def test_an_accept_is_added_under_its_scope_without_duplicates() -> None:
    before = {STORY_0: ("tests/a.py",)}

    after = with_accepts(before, STORY_0, ("tests/a.py", "tests/b.py", "tests/b.py"))
    root = with_accepts(after, None, ("AGENTS.md",))

    assert after == {STORY_0: ("tests/a.py", "tests/b.py")}
    assert root == {STORY_0: ("tests/a.py", "tests/b.py"), "": ("AGENTS.md",)}
    assert before == {STORY_0: ("tests/a.py",)}


def test_every_accept_of_the_run_is_listed_once_legacy_first() -> None:
    run = a_run(
        accepted_paths=("old.py", "tests/a.py"),
        frame_accepts={STORY_0: ("tests/a.py",), STORY_1: ("tests/b.py", "old.py")},
    )

    assert all_accepted(run) == ("old.py", "tests/a.py", "tests/b.py")


def test_the_environment_answers_for_the_row_frame() -> None:
    env = an_environment(accepted_paths=("old.py",), frame_accepts={STORY_0: ("tests/a.py",)})

    assert env.accepted_for(STORY_0) == ("old.py", "tests/a.py")
    assert env.accepted_for(STORY_1) == ("old.py",)
    assert an_environment().accepted_for(None) == ()


# ── storage and API ─────────────────────────────────────────────────────────


def test_the_column_is_jsonb_defaulting_to_an_empty_object() -> None:
    column = Base.metadata.tables["run"].columns["frame_accepts"]

    assert isinstance(column.type, JSONB)
    assert column.server_default is not None
    assert "'{}'::jsonb" in str(column.server_default.arg)


def test_the_scopes_are_stored_as_json_lists_and_read_back_as_tuples() -> None:
    run = a_run(frame_accepts={STORY_0: ("tests/a.py",), "": ("AGENTS.md",)})

    values = runs_module.row_values(run)

    assert values["frame_accepts"] == {STORY_0: ["tests/a.py"], "": ["AGENTS.md"]}
    assert runs_module.to_entity(RunRow(**values)) == run


def test_a_row_the_database_has_not_defaulted_yet_reads_as_no_accepts() -> None:
    values = runs_module.row_values(a_run())
    values["frame_accepts"] = None

    assert runs_module.to_entity(RunRow(**values)).frame_accepts == {}


def test_the_api_lists_the_union_in_the_same_shape() -> None:
    run = a_run(accepted_paths=("old.py",), frame_accepts={STORY_0: ("tests/a.py", "old.py")})

    summary = RunDetailSummaryOut.of_run(run, admitted_signals=())

    assert summary.accepted_paths == ["old.py", "tests/a.py"]
