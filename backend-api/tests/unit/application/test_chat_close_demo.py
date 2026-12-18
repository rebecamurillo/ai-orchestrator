"""The closing-notice pass for the 2026-12-18 chat demo (owner approval, 2026-12-17/18): the
"running again" clause from the stop's own story and epic, and the ✅ reaction on the thread
root once the notice has posted — best-effort, once, never retried."""

from __future__ import annotations

from typing import Any

import pytest
from structlog.testing import capture_logs

from orchestrator.application.jobs.chat_close import post_close_notices
from orchestrator.application.jobs.chat_ports import RateLimitWatch
from orchestrator.application.rules.chat_close import CLOSED_REACTION
from orchestrator.domain.entities.chat_thread import ChatThread
from orchestrator.domain.ports.chat import ChatError, ChatRateLimited, ThreadRef
from tests.unit.fakes.chat import FakeChatChannel
from tests.unit.fakes.chat_world import TOKEN, World, a_row
from tests.unit.initiative_fixtures import an_initiative

BUILD = "epics[1].stories[0].build"


class Closed:
    """A Run whose stop 3 at `BUILD` (story 2-1) ended with `event`, its thread closed and
    owing its notice."""

    def __init__(self, event: str = "answer", status: str = "running", **run: Any) -> None:
        self.world = World()
        self.channel = self.world.add_channel()
        self.run = self.world.add_run(park_seq=3, **run)
        self.world.add_rows(a_row(self.run.id, 1, BUILD, story_id="2-1"))
        self.world.clock.advance(1)
        self.world.add_record(
            self.run.id, event="blocked", actor="machine", path=BUILD, text="Which schema?"
        )
        self.world.clock.advance(1)
        self.world.add_record(self.run.id, event=event)
        self.run = self.world.update_run(
            self.run, status=status, park_kind=None, park_path=None, park_reason=None
        )
        self.thread = self.world.add_thread(
            self.run,
            state="closed",
            closed_at=self.world.clock.now(),
            close_notice="due",
            park_kind="blocked",
        )

    def as_build(self) -> None:
        initiative = an_initiative(project_id=self.world.project.id)
        self.world.initiatives.add(initiative)
        self.run = self.world.update_run(
            self.run, initiative_id=initiative.id, initiative_round=1, initiative_position=1
        )

    def stored(self) -> ChatThread:
        return self.world.threads.threads[self.thread.id]

    def poll(self) -> list[dict[str, Any]]:
        with capture_logs() as logs:
            self.world.poll()
        return logs

    def notice(self) -> str:
        ((_, text),) = self.world.chat.replies
        return text


def first_line(text: str) -> str:
    return text.split("\n", 1)[0]


# ── running again ────────────────────────────────────────────────────────────────────────


def test_an_answered_build_stop_says_where_the_build_runs_again() -> None:
    closed = Closed()
    closed.as_build()

    closed.poll()

    assert first_line(closed.notice()) == (
        "Closed · stop 3 · answered by the Operator (Run page or API)"
        " · build running again on story 2-1 of epic 2"
    )


def test_a_continued_run_that_is_not_a_build_says_run_running_again() -> None:
    closed = Closed(event="continue")

    closed.poll()

    assert first_line(closed.notice()).endswith(" · Run running again")


def test_a_spec_run_of_an_initiative_is_not_a_build() -> None:
    closed = Closed()
    initiative = an_initiative(project_id=closed.world.project.id)
    closed.world.initiatives.add(initiative)
    closed.world.update_run(closed.run, initiative_id=initiative.id, initiative_position=0)

    closed.poll()

    assert first_line(closed.notice()).endswith(" · Run running again")


def test_an_initiative_that_is_gone_is_not_a_build() -> None:
    closed = Closed(initiative_id=an_initiative().id, initiative_round=1, initiative_position=1)

    closed.poll()

    assert first_line(closed.notice()).endswith(" · Run running again")


def test_a_build_stop_whose_park_row_is_gone_says_run_running_again() -> None:
    closed = Closed()
    closed.as_build()
    closed.world.steps.steps.clear()

    closed.poll()

    assert first_line(closed.notice()).endswith(" · Run running again")


def test_a_cancel_keeps_todays_words() -> None:
    closed = Closed(event="cancel", status="cancelled")
    closed.as_build()

    closed.poll()

    assert first_line(closed.notice()) == (
        "Closed · stop 3 · Run cancelled by the Operator (Run page or API)"
    )


def test_the_notice_never_carries_the_answer_text() -> None:
    closed = Closed()
    closed.as_build()
    closed.world.records.records.clear()
    closed.world.add_record(closed.run.id, event="blocked", actor="machine", path=BUILD, text="q")
    closed.world.add_record(closed.run.id, event="answer", payload={"text": "use schema v9"})

    closed.poll()

    assert "schema v9" not in closed.notice()


# ── the ✅ reaction ──────────────────────────────────────────────────────────────────────


def test_the_root_gets_a_check_mark_after_the_notice_posts() -> None:
    closed = Closed()

    logs = closed.poll()

    assert closed.world.chat.reactions == [(ThreadRef(id=f"root-{closed.run.id}"), CLOSED_REACTION)]
    assert CLOSED_REACTION == "white_check_mark"
    assert closed.stored().close_notice == "posted"
    assert [line["event"] for line in logs].count("chat thread marked closed") == 1


def test_a_second_fire_reacts_no_more() -> None:
    closed = Closed()
    closed.poll()

    closed.poll()

    assert len(closed.world.chat.reactions) == 1


def test_a_notice_that_fails_gets_no_reaction() -> None:
    closed = Closed()
    closed.world.chat.fail_next(ChatError("500 down"))

    closed.poll()

    assert closed.world.chat.reactions == []
    assert closed.stored().close_notice == "failed"


@pytest.mark.parametrize("error", [ChatError(f"403 {TOKEN}"), RuntimeError(TOKEN)])
def test_a_failed_reaction_is_logged_by_class_and_never_retried(error: Exception) -> None:
    closed = Closed()
    closed.world.chat.react_error = error

    logs = closed.poll()
    closed.world.chat.react_error = None
    closed.poll()

    assert closed.world.chat.reactions == []
    assert closed.stored().close_notice == "posted"
    (line,) = [line for line in logs if line["event"] == "chat close reaction failed"]
    assert line["error_class"] == type(error).__name__
    assert line["thread_id"] == str(closed.thread.id)
    assert TOKEN not in repr(logs)


def test_a_rate_limited_reaction_marks_the_watch_and_keeps_the_notice() -> None:
    closed = Closed()
    closed.world.chat.react_error = ChatRateLimited("429 wait", "429")
    watch = RateLimitWatch(closed.world.chat)

    with capture_logs():
        failed = post_close_notices(closed.world.ports(), closed.channel, watch)

    assert failed is False
    assert watch.rate_limited is True
    assert closed.stored().close_notice == "posted"


def test_the_watch_and_the_fake_pass_a_reaction_through() -> None:
    chat = FakeChatChannel()
    watch = RateLimitWatch(chat)

    watch.react(ThreadRef(id="t"), "white_check_mark")
    chat.fail_next(ChatError("500"))
    with pytest.raises(ChatError):
        watch.react(ThreadRef(id="t"), "white_check_mark")

    assert chat.reactions == [(ThreadRef(id="t"), "white_check_mark")]
    assert watch.rate_limited is False


def test_a_run_gone_before_the_claim_posts_nothing() -> None:
    closed = Closed()
    closed.world.runs.runs.pop(closed.run.id)

    closed.poll()

    assert closed.world.chat.replies == []
