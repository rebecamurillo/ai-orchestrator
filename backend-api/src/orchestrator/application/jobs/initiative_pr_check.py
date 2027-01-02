"""The initiative pull-request check: an initiative is done once its build's pull requests merged.

Writes `pr_merged_at` and nothing else (AD-36 "Writers"); the status itself stays computed.
"""

from __future__ import annotations

import re
from dataclasses import dataclass
from uuid import UUID

import structlog

from orchestrator.application.rules.initiative_status import build_index
from orchestrator.domain.entities.initiative import Initiative
from orchestrator.domain.entities.run_records import ROOT_PATH
from orchestrator.domain.ports.clock import Clock
from orchestrator.domain.ports.initiative_runs import InitiativeRunReads
from orchestrator.domain.ports.initiatives import InitiativeRepository
from orchestrator.domain.ports.pull_requests import PullRequests
from orchestrator.domain.ports.run_records import RunRepositoryRecords
from orchestrator.domain.ports.unit_of_work import UnitOfWork

log = structlog.get_logger(__name__)

#: The inverse of the `pr.link` step's compare URL.
COMPARE_URL_PATTERN = re.compile(
    r"^https://github\.com/(?P<owner>[^/]+)/(?P<repo>[^/]+)/compare/(?P<base>.+?)\.\.\.(?P<branch>.+)$"
)
UNREADABLE = "GitHub unreadable"
UNPARSABLE = "unparsable compare url"
NO_COMMIT = "build pushed no commit"

PullRequestKey = tuple[str, str, str, str]  # owner, repo, base, branch


@dataclass(frozen=True)
class InitiativePrCheckPorts:
    uow: UnitOfWork
    initiatives: InitiativeRepository
    runs: InitiativeRunReads
    pull_requests: PullRequests
    clock: Clock
    records: RunRepositoryRecords | None = None


def run_initiative_pr_check(ports: InitiativePrCheckPorts) -> tuple[UUID, ...]:
    """The ids of the initiatives marked merged by this pass."""
    with ports.uow:
        candidates = [
            (initiative.id, keys, contained_allowed)
            for initiative in ports.initiatives.list()
            if initiative.is_open
            for keys, contained_allowed in [_build_keys(ports, initiative)]
            if keys
        ]
    return tuple(
        initiative_id
        for initiative_id, keys, contained_allowed in candidates
        if _all_merged(ports, initiative_id, keys, contained_allowed)
        and _mark_merged(ports, initiative_id)
    )


def _build_keys(
    ports: InitiativePrCheckPorts, initiative: Initiative
) -> tuple[list[PullRequestKey], bool]:
    """The pull-request keys of the latest build, and whether the `contained` fallback may run."""
    index = build_index(initiative)
    every = ports.runs.list_for_initiative(initiative.id)
    runs = [run for run in every if index is not None and run.initiative_position == index]
    latest = max(runs, key=lambda run: run.created_at, default=None)
    newest = max(every, key=lambda run: run.created_at, default=None)
    # Only the initiative's latest Run is read (epic 7 SPEC "The status table, read"): a done
    # build of an earlier round, with a reopened round after it, is not checked.
    if latest is None or newest is None or newest.id != latest.id or latest.status != "done":
        return [], True
    contained_allowed = not _pushed_no_commit(ports, latest.id)
    if not contained_allowed:
        # A branch pushed at the base tip compares `identical` the day it is pushed: `contained`
        # cannot tell it from a landed one. A merged pull request still counts (issue 111,
        # decision 2027-01-01).
        log.info("initiative_pr_check", reason=NO_COMMIT, initiative_id=str(initiative.id))
    keys: list[PullRequestKey] = []
    for url in latest.compare_urls:
        found = COMPARE_URL_PATTERN.match(url)
        if found is None:
            log.warning(
                "initiative_pr_check",
                reason=UNPARSABLE,
                url=url,
                initiative_id=str(initiative.id),
            )
            continue
        keys.append((found["owner"], found["repo"], found["base"], found["branch"]))
    return keys, contained_allowed


def _pushed_no_commit(ports: InitiativePrCheckPorts, run_id: UUID) -> bool:
    if ports.records is None:
        return False
    record = ports.records.get(run_id, ROOT_PATH)
    if record is None or record.base_tip is None or record.head_pushed is None:
        return False
    return record.base_tip == record.head_pushed


def _all_merged(
    ports: InitiativePrCheckPorts,
    initiative_id: UUID,
    keys: list[PullRequestKey],
    contained_allowed: bool,
) -> bool:
    answers = [_landed(ports, key, contained_allowed) for key in keys]
    if None in answers:
        log.warning("initiative_pr_check", reason=UNREADABLE, initiative_id=str(initiative_id))
    return all(answer is True for answer in answers)


def _landed(
    ports: InitiativePrCheckPorts, key: PullRequestKey, contained_allowed: bool
) -> bool | None:
    owner, repo, base, branch = key
    merged = ports.pull_requests.merged(owner, repo, branch)
    if merged is not False or not contained_allowed:
        return merged
    # A branch landed without a pull request has none to find: its head sits in the base.
    return ports.pull_requests.contained(owner, repo, base, branch)


def _mark_merged(ports: InitiativePrCheckPorts, initiative_id: UUID) -> bool:
    with ports.uow:
        current = ports.initiatives.get_for_update(initiative_id)
        if current is None or not current.is_open:
            return False
        ports.initiatives.update(current.model_copy(update={"pr_merged_at": ports.clock.now()}))
        ports.uow.commit()
    return True
