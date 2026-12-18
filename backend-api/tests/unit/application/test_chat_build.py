"""`jobs/chat_build.py`: the "Build started" channel post (owner approval, 2026-12-17/18).

One top-level post per initiative build Run once it has started, claimed by a unique insert
committed before the post, so overlapping fires post once and a failed post is never sent
again (hard rule 7). Spec and merge Runs, Runs of other Projects, Runs that have not started
or have ended, and Runs started before the channel was stored get none."""

from __future__ import annotations

from datetime import timedelta
from typing import Any

import pytest
from structlog.testing import capture_logs

from orchestrator.application.jobs import chat_build, chat_poll
from orchestrator.application.jobs.chat_build import is_build_run, plan_counts, post_builds
from orchestrator.application.jobs.chat_ports import RateLimitWatch
from orchestrator.domain.entities.chat_thread import ChatBuildNotice
from orchestrator.domain.entities.run import Run
from orchestrator.domain.ports.chat import ChatError, ChatRateLimited
from orchestrator.domain.values import Worktree
from tests.unit.fakes.chat_world import START, TOKEN, World, a_row
from tests.unit.initiative_fixtures import an_initiative

URL = "https://orch.example.com/workflows/"


class Builds:
    """A Project on its channel, with an initiative whose position 1 is its build."""

    def __init__(self, **channel: Any) -> None:
        self.world = World()
        self.channel = self.world.add_channel(**channel)
        self.initiative = an_initiative(project_id=self.world.project.id, name="Snake")
        self.world.initiatives.add(self.initiative)
        self.rounds = 0

    def run(self, position: int = 1, **overrides: Any) -> Run:
        """A Run of its own round, so a later build Run is a new Run, as a reopen makes."""
        self.rounds += 1
        fields: dict[str, Any] = {
            "status": "running",
            "park_kind": None,
            "park_path": None,
            "park_reason": None,
            "started_at": START,
            "initiative_id": self.initiative.id,
            "initiative_round": self.rounds,
            "initiative_position": position,
            "worktrees": (
                Worktree(branch="feat/snake", path="/w/s", created_branch=True, pushed=False),
            ),
            "worktree_path": "/w/s",
        }
        fields.update(overrides)
        run = self.world.add_run(**fields)
        self.world.add_rows(
            a_row(run.id, 1, "epics[0].stories[0].build", status="planned"),
            a_row(run.id, 2, "epics[0].stories[1].build", status="planned"),
            a_row(run.id, 3, "epics[1].stories[0].build", status="planned"),
            a_row(run.id, 4, "epics[1].push", kind="git.push", status="planned"),
        )
        return run

    def poll(self) -> list[dict[str, Any]]:
        with capture_logs() as logs:
            self.world.poll()
        return logs

    def posts(self) -> list[str]:
        return [text for text, _ in self.world.chat.posts]


def test_a_started_build_run_posts_one_build_started_line() -> None:
    builds = Builds()
    run = builds.run()

    logs = builds.poll()

    assert builds.posts() == [
        "Build started · initiative Snake · Mixed Signals / orchestrator · branch feat/snake"
        f" · 2 epics, 3 stories\nRun: {URL}{run.id}"
    ]
    assert builds.world.chat.posts[0][1] == ()
    assert builds.world.notices.builds[run.id].error is None
    assert [line["event"] for line in logs].count("chat build notice posted") == 1


def test_a_second_fire_posts_nothing_more() -> None:
    builds = Builds()
    builds.run()
    builds.poll()

    builds.poll()

    assert len(builds.posts()) == 1


def test_a_new_build_run_gets_its_own_post() -> None:
    builds = Builds()
    builds.run()
    builds.poll()

    builds.run(status="needs_you", park_kind="blocked", park_path="x", park_reason="q")
    builds.poll()

    started = [post for post in builds.posts() if post.startswith("Build started")]
    assert len(started) == len(builds.world.notices.builds)
    assert len(builds.world.notices.builds) == builds.rounds


def test_metadata_only_posts_the_same_line() -> None:
    builds = Builds(metadata_only=True)
    builds.run()

    builds.poll()

    assert builds.posts()[0].startswith("Build started · initiative Snake · ")


@pytest.mark.parametrize(
    "overrides",
    [
        {"position": 0},
        {"initiative_id": None, "initiative_position": None},
        {"started_at": None, "status": "queued"},
        {"status": "done"},
        {"started_at": START - timedelta(days=2)},
    ],
)
def test_runs_that_are_not_a_started_live_build_are_not_posted(overrides: dict[str, Any]) -> None:
    builds = Builds()
    builds.run(**overrides)

    builds.poll()

    assert builds.posts() == []
    assert builds.world.notices.builds == {}


def test_another_projects_build_is_not_posted_here() -> None:
    builds = Builds()
    other = builds.world.add_project("Other")
    builds.run(project_id=other.id)

    builds.poll()

    assert builds.posts() == []


def test_a_build_of_an_initiative_that_is_gone_is_not_posted() -> None:
    builds = Builds()
    builds.run(initiative_id=an_initiative().id)

    builds.poll()

    assert builds.posts() == []


def test_a_run_claimed_by_an_overlapping_fire_is_not_posted_again() -> None:
    builds = Builds()
    run = builds.run()
    ports = builds.world.ports()
    (listed,) = builds.world.notices.unposted_builds(builds.world.project.id, START)
    builds.world.poll()

    with capture_logs():
        post_builds(ports, builds.channel, builds.world.chat, TOKEN)
    assert listed.id == run.id

    assert len(builds.posts()) == 1


def test_a_claim_taken_after_the_listing_posts_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    builds = Builds()
    run = builds.run()
    stale = builds.world.notices.unposted_builds(builds.world.project.id, START)
    builds.world.notices.add_build(ChatBuildNotice(run_id=run.id, created_at=START))
    monkeypatch.setattr(builds.world.notices, "unposted_builds", lambda *_: stale)

    with capture_logs():
        post_builds(builds.world.ports(), builds.channel, builds.world.chat, TOKEN)

    assert builds.posts() == []


def test_a_failed_post_keeps_its_error_redacted_and_is_never_reposted() -> None:
    builds = Builds()
    run = builds.run()
    builds.world.chat.fail_next(ChatError(f"403 forbidden {TOKEN}"))

    logs = builds.poll()
    builds.poll()

    assert builds.posts() == []
    assert builds.world.notices.builds[run.id].error == "403 forbidden ***"
    (line,) = [line for line in logs if line["event"] == "chat build notice failed"]
    assert (line["run_id"], line["error_class"]) == (str(run.id), "ChatError")
    assert TOKEN not in repr(logs)


def test_an_internal_failure_keeps_its_class_only() -> None:
    builds = Builds()
    run = builds.run()

    def boom() -> None:
        raise RuntimeError(TOKEN)

    builds.world.chat.on_send = boom
    logs = builds.poll()

    assert builds.world.notices.builds[run.id].error == "internal: RuntimeError"
    assert TOKEN not in repr(logs)


def test_a_rate_limit_ends_the_pass_and_the_later_passes() -> None:
    builds = Builds()
    first = builds.run()
    second = builds.run()
    builds.world.chat.fail_next(ChatRateLimited("429 wait 3s", "429"))
    watch = RateLimitWatch(builds.world.chat)

    with capture_logs():
        post_builds(builds.world.ports(), builds.channel, watch, TOKEN)

    assert watch.rate_limited is True
    assert set(builds.world.notices.builds) == {first.id}
    assert second.id not in builds.world.notices.builds


def test_a_listing_that_fails_is_logged_and_the_pass_ends(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    builds = Builds()
    builds.run()

    def broken(*_: Any) -> list[Run]:
        raise RuntimeError("db down")

    monkeypatch.setattr(builds.world.notices, "unposted_builds", broken)
    with capture_logs() as logs:
        post_builds(builds.world.ports(), builds.channel, builds.world.chat, TOKEN)

    assert builds.posts() == []
    assert [line["error_class"] for line in logs] == ["RuntimeError"]


def test_a_run_that_raises_is_logged_and_the_next_is_posted(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    builds = Builds()
    first = builds.run()
    builds.run()
    real = chat_build._claim

    def claim(ports: Any, channel: Any, run: Run) -> Any:
        if run.id == first.id:
            raise RuntimeError("boom")
        return real(ports, channel, run)

    monkeypatch.setattr(chat_build, "_claim", claim)
    with capture_logs() as logs:
        post_builds(builds.world.ports(), builds.channel, builds.world.chat, TOKEN)

    assert len(builds.posts()) == 1
    assert [line["run_id"] for line in logs if line["log_level"] == "warning"] == [str(first.id)]


def test_is_build_run_reads_the_frozen_sequence() -> None:
    builds = Builds()
    chat = builds.world.chat_ports()

    assert is_build_run(chat, builds.run(position=1)) is True
    assert is_build_run(chat, builds.run(position=0)) is False
    unplaced = builds.run().model_copy(update={"initiative_position": None})
    assert is_build_run(chat, unplaced) is False


def test_plan_counts_counts_story_frames_and_their_epics() -> None:
    builds = Builds()
    run = builds.run()

    assert plan_counts(builds.world.steps.list_for_run(run.id)) == (2, 3)
    assert plan_counts([a_row(run.id, 1, "stories[0].build")]) == (0, 1)
    assert plan_counts([]) == (0, 0)


def test_the_build_pass_runs_after_the_stops_and_before_the_reminders(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    world = World()
    world.add_channel()
    calls: list[str] = []
    for name in ("post_stops", "post_builds", "remind_threads"):

        def record(*_: Any, _name: str = name, **__: Any) -> None:
            calls.append(_name)

        monkeypatch.setattr(chat_poll, name, record)

    world.poll()

    assert calls == ["post_stops", "post_builds", "remind_threads"]


def test_a_rate_limited_stop_post_skips_the_build_pass(monkeypatch: pytest.MonkeyPatch) -> None:
    world = World()
    world.add_channel()
    calls: list[str] = []

    def limited(_: Any, opened: Any) -> None:
        opened.chat.rate_limited = True

    def record(*_: Any) -> None:
        calls.append("post_builds")

    monkeypatch.setattr(chat_poll, "post_stops", limited)
    monkeypatch.setattr(chat_poll, "post_builds", record)

    world.poll()

    assert calls == []
