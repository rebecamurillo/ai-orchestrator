"""The words the 2026-12-18 chat demo changes add (owner approval, 2026-12-17/18): the stop
post's `Branch:` line, the `Build started` channel line, and the closing notice's
"running again" clause. Pure rules from `rules/chat_message.py` and `rules/chat_close.py`."""

from __future__ import annotations

from datetime import UTC, datetime
from typing import Any

import pytest

from orchestrator.application.rules.chat_close import (
    RUN_RUNNING_AGAIN,
    Ending,
    Resume,
    close_line,
    running_again,
)
from orchestrator.application.rules.chat_message import (
    CONTINUATION,
    FIELD_CAP,
    BuildFacts,
    StopFacts,
    build_line,
    compose_stop,
)
from orchestrator.domain.entities.gate_record import GateRecord
from orchestrator.domain.ids import new_id

URL = "https://orch.example.com/workflows/r1"
AT = datetime(2026, 12, 18, 9, 0, tzinfo=UTC)


def stop(**overrides: Any) -> StopFacts:
    fields: dict[str, Any] = {
        "project": "Mixed Signals",
        "repository": "orchestrator",
        "park_kind": "blocked",
        "park_seq": 3,
        "folder": "specs/gates",
        "epic": 2,
        "story_id": "2-1",
        "row_label": "build",
        "question": "Which schema?",
        "run_url": URL,
    }
    fields.update(overrides)
    return StopFacts(**fields)


def build(**overrides: Any) -> BuildFacts:
    fields: dict[str, Any] = {
        "initiative": "Snake",
        "project": "Mixed Signals",
        "repository": "orchestrator",
        "branch": "feat/snake",
        "epics": 2,
        "stories": 5,
        "run_url": URL,
    }
    fields.update(overrides)
    return BuildFacts(**fields)


def record(event: str, actor: str = "operator", **fields: Any) -> GateRecord:
    return GateRecord(id=new_id(), run_id=new_id(), at=AT, event=event, actor=actor, **fields)


def ending(event: str | None) -> Ending:
    park = record("blocked", "machine", path="epics[1].stories[0].build")
    return Ending(park=park, record=None if event is None else record(event))


# ── the stop post's branch line ──────────────────────────────────────────────────────────


def test_the_stop_post_names_the_working_branch_on_its_own_line() -> None:
    post = compose_stop(stop(branch="feat/snake-2"), metadata_only=False)

    lines = post.text.split("\n")
    assert "Branch: feat/snake-2" in lines
    assert lines.index("Branch: feat/snake-2") == lines.index("Initiative: specs/gates") + 1


def test_no_branch_leaves_the_line_out() -> None:
    assert "Branch:" not in compose_stop(stop(), metadata_only=False).text


@pytest.mark.parametrize("metadata_only", [True, False])
def test_the_branch_is_a_single_line_fact_cleaned_and_capped(metadata_only: bool) -> None:
    branch = "feat/" + chr(0x202E) + "x\nnext" + "b" * FIELD_CAP

    text = compose_stop(stop(branch=branch), metadata_only).text

    (line,) = [line for line in text.split("\n") if line.startswith("Branch: ")]
    assert line == "Branch: " + ("feat/x next" + "b" * FIELD_CAP)[:FIELD_CAP]
    assert CONTINUATION not in text


# ── the build-started line ───────────────────────────────────────────────────────────────


def test_the_build_line_names_the_initiative_project_repository_branch_and_counts() -> None:
    post = build_line(build())

    assert post.text == (
        "Build started · initiative Snake · Mixed Signals / orchestrator · branch feat/snake"
        " · 2 epics, 5 stories"
    )
    assert post.suffix == f"\nRun: {URL}"


def test_no_base_url_and_no_branch_leave_their_parts_out() -> None:
    post = build_line(build(branch="", run_url=None))

    assert post.text == (
        "Build started · initiative Snake · Mixed Signals / orchestrator · 2 epics, 5 stories"
    )
    assert post.suffix == ""


def test_every_build_fact_is_one_line_cleaned_and_capped() -> None:
    post = build_line(build(initiative="Sn\u0007ake\n## heading", repository="r" * 500))

    assert "\n" not in post.text
    assert "Snake ## heading" in post.text
    assert "r" * FIELD_CAP + " ·" in post.text
    assert "r" * (FIELD_CAP + 1) not in post.text


# ── the closing notice's running-again clause ────────────────────────────────────────────


@pytest.mark.parametrize(
    "event", ["answer", "continue", "retry", "terminal_resume", "budget_raise"]
)
@pytest.mark.parametrize("status", ["queued", "running", "needs_you"])
def test_a_resuming_signal_on_a_live_build_names_the_story_and_epic(
    event: str, status: str
) -> None:
    clause = running_again(ending(event), status, Resume(build=True, story="2-1", epic=2))

    assert clause == " · build running again on story 2-1 of epic 2"


def test_a_build_story_with_no_epic_names_the_story_alone() -> None:
    clause = running_again(ending("answer"), "running", Resume(build=True, story="1-1"))

    assert clause == " · build running again on story 1-1"


@pytest.mark.parametrize(
    "where",
    [Resume(build=False, story="2-1", epic=2), Resume(build=True), Resume(build=True, story="")],
)
def test_a_run_that_is_not_a_build_or_has_no_story_reads_run_running_again(
    where: Resume,
) -> None:
    assert running_again(ending("continue"), "running", where) == RUN_RUNNING_AGAIN
    assert RUN_RUNNING_AGAIN == " · Run running again"


@pytest.mark.parametrize("status", ["done", "failed", "cancelled"])
def test_a_run_no_longer_live_adds_nothing(status: str) -> None:
    assert running_again(ending("answer"), status, Resume(build=True, story="2-1")) == ""


@pytest.mark.parametrize("event", [None, "cancel", "skip_story", "step_close", "done", "failed"])
def test_an_end_that_does_not_resume_work_adds_nothing(event: str | None) -> None:
    assert running_again(ending(event), "running", Resume(build=True, story="2-1")) == ""


def test_the_story_in_the_clause_is_cleaned_to_one_line() -> None:
    clause = running_again(ending("answer"), "running", Resume(build=True, story="2-1\n# x"))

    assert clause == " · build running again on story 2-1 # x"


def test_the_closing_notice_carries_the_clause_after_how_the_stop_ended() -> None:
    clause = " · build running again on story 2-1 of epic 2"

    post = close_line(ending("answer"), 3, URL, resumed=clause)

    assert post.text == (
        "Closed · stop 3 · answered by the Operator (Run page or API)"
        " · build running again on story 2-1 of epic 2\n"
        "Replies in this thread are no longer read."
    )
    assert post.suffix == f"\nRun: {URL}"


def test_the_closing_notice_without_a_clause_keeps_todays_words() -> None:
    post = close_line(ending("cancel"), 3, URL)

    assert post.text == (
        "Closed · stop 3 · Run cancelled by the Operator (Run page or API)\n"
        "Replies in this thread are no longer read."
    )
