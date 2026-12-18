"""The build-started pass (owner approval, 2026-12-17/18): one top-level channel line when an
initiative's build Run has started.

The build Run is the one the frozen sequence classifies as the build (`is_build`: the first
`auto` workflow after a spec), never a workflow or template name, so spec and merge Runs get
no line. Each started, live initiative Run of the Project since the channel was stored is
listed; a build Run is claimed by inserting its `chat_build_notice` row, committed before
the post, so overlapping fires post once, and a restarted or new build Run, being a new Run,
gets its own line. A failed post keeps its error on the row and is never posted again
(hard rule 7); a rate limit ends the pass. It reads only the walker's rows, never the
engine, so the walker's step sequence is unchanged. It writes no status (AD-8).
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final

import structlog

from orchestrator.application.jobs.chat_facts import working_branch
from orchestrator.application.jobs.chat_ports import ChatPollPorts, ChatPorts, error_class, redacted
from orchestrator.application.rules.chat_message import BuildFacts, build_line, run_link
from orchestrator.application.rules.frames import epic_frame, story_frame
from orchestrator.application.rules.initiative_transitions import is_build
from orchestrator.domain.entities.chat_thread import ChatBuildNotice
from orchestrator.domain.entities.initiative import Initiative
from orchestrator.domain.entities.project_channel import ProjectChannel
from orchestrator.domain.entities.run import Run
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.ports.chat import ChatChannel, ChatError, ChatRateLimited

log = structlog.get_logger(__name__)

FAILED: Final = "chat build notice failed"
INTERNAL: Final = "internal: {name}"


def is_build_run(chat: ChatPorts, run: Run) -> bool:
    return _build_initiative(chat, run) is not None


def plan_counts(rows: Sequence[StepRun]) -> tuple[int, int]:
    """`(epics, stories)` the plan holds: its distinct story frames, and the epic frames
    they sit in."""
    stories = {frame for row in rows if (frame := story_frame(row.path)) is not None}
    epics = {frame for story in stories if (frame := epic_frame(story)) is not None}
    return len(epics), len(stories)


def post_builds(
    ports: ChatPollPorts, channel: ProjectChannel, chat: ChatChannel, token: str
) -> None:
    """Post the `Build started` line of every unclaimed started build Run, oldest first."""
    try:
        with ports.chat.writers.uow:
            runs = ports.chat.notices.unposted_builds(channel.project_id, channel.created_at)
    except Exception as error:
        log.warning(FAILED, project_id=str(channel.project_id), error_class=error_class(error))
        return
    for run in runs:
        try:
            if _build_one(ports, channel, chat, token, run):
                return
        except Exception as error:
            log.warning(FAILED, run_id=str(run.id), error_class=error_class(error))


def _build_one(
    ports: ChatPollPorts, channel: ProjectChannel, chat: ChatChannel, token: str, run: Run
) -> bool:
    """Claim and post one Run's line; `True` when the platform refused it for its rate."""
    facts = _claim(ports, channel, run)
    if facts is None:
        return False
    post = build_line(facts)
    try:
        chat.post(post.text, (), post.suffix)
    except ChatError as error:
        _keep_error(ports, run, redacted(error.detail, token))
        log.warning(FAILED, run_id=str(run.id), error_class=error_class(error))
        return isinstance(error, ChatRateLimited)
    except Exception as error:
        _keep_error(ports, run, INTERNAL.format(name=error_class(error)))
        log.warning(FAILED, run_id=str(run.id), error_class=error_class(error))
        return False
    log.info("chat build notice posted", run_id=str(run.id))
    return False


def _claim(ports: ChatPollPorts, channel: ProjectChannel, run: Run) -> BuildFacts | None:
    chat = ports.chat
    with chat.writers.uow:
        initiative = _build_initiative(chat, run)
        if initiative is None:
            return None
        if not chat.notices.add_build(ChatBuildNotice(run_id=run.id, created_at=ports.clock.now())):
            return None
        project = chat.projects.get(channel.project_id)
        repository = chat.repositories.get(run.repository_id)
        rows = chat.writers.steps.list_for_run(run.id)
        epics, stories = plan_counts(rows)
        facts = BuildFacts(
            initiative=initiative.name,
            project=project.name if project is not None else "",
            repository=repository.slug if repository is not None else "",
            branch=working_branch(run, rows),
            epics=epics,
            stories=stories,
            run_url=run_link(ports.public_base_url, run.id),
        )
        chat.writers.uow.commit()
    return facts


def _build_initiative(chat: ChatPorts, run: Run) -> Initiative | None:
    """The Run's initiative when the Run is that initiative's build, else `None`."""
    if run.initiative_id is None or run.initiative_position is None:
        return None
    initiative = chat.initiatives.get(run.initiative_id)
    if initiative is None or not is_build(initiative.sequence, run.initiative_position):
        return None
    return initiative


def _keep_error(ports: ChatPollPorts, run: Run, error: str) -> None:
    with ports.chat.writers.uow:
        ports.chat.notices.set_build_error(run.id, error)
        ports.chat.writers.uow.commit()
