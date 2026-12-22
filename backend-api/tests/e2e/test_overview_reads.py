"""`GET /api/v1/overview` on the real database: the bearer, the open-Run half and the
initiative filter (initiative orchestrator-garden-dashboard, epic 1, 2026-12-21; SPEC CAP-1,
CAP-2; ARCHITECTURE.md G-3, § 14 A-1, A-3, A-4).

`test_overview.py` settles the counts and the cost. This file settles what only Postgres and
the real app settle for the rest of the payload: the 401 the overview answers to anything but
a credential, the running steps and their open attempt as the adapters store them, the park
as the stored gate records date it, and the stored `cancelled_at` filter.

The Runs it seeds hold no engine reference, so the walker never takes them, and each test
ends its open Runs before it returns.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from sqlalchemy import text

from orchestrator.domain.entities.attempt import Attempt
from orchestrator.domain.entities.gate_record import GateRecord
from orchestrator.domain.entities.initiative import FrozenSequence, FrozenWorkflow, Initiative
from orchestrator.domain.entities.project import Project
from orchestrator.domain.entities.project_package import GateWords
from orchestrator.domain.entities.repository import CloneCheck, Repository
from orchestrator.domain.entities.run import Run
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.ids import new_id
from orchestrator.infrastructure.db import (
    SQLAlchemyAttemptRepository,
    SQLAlchemyGateRecordRepository,
    SQLAlchemyInitiativeRepository,
    SQLAlchemyProjectRepository,
    SQLAlchemyRepositoryRepository,
    SQLAlchemyRunRepository,
    SQLAlchemyStepRunRepository,
    SQLAlchemyUnitOfWork,
    create_engine_from,
    create_session_factory,
)
from orchestrator.infrastructure.settings import Settings

HTTP_OK = 200
HTTP_UNAUTHORIZED = 401
OVERVIEW = "/api/v1/overview"
AT = datetime(2026, 12, 21, 13, 0, tzinfo=UTC)
END_RUNS = text("update public.run set status = 'done', ended_at = now() where id = any(:ids)")


@pytest.fixture
def api(stack: str, bearer: dict[str, str]) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=10.0) as client:
        yield client


@pytest.fixture
def session_factory(stack: str) -> Iterator[Any]:
    engine = create_engine_from(Settings())
    try:
        yield create_session_factory(engine)
    finally:
        engine.dispose()


def _iso(moment: datetime) -> str:
    return moment.isoformat().replace("+00:00", "Z")


def _sequence() -> FrozenSequence:
    build = FrozenWorkflow(
        workflow="build",
        template="e2e/build",
        version=1,
        type="auto",
        shown_as="workflow",
        steps=(),
    )
    return FrozenSequence(
        package="e2e",
        sha="e2e",
        workflows=(build,),
        gate=GateWords(pass_words=("pass",), fail_words=("fail",), owners_key="owners"),
        status_map={"done": "done"},
    )


class Seeded:
    """A Project and Repository of the test's own, and helpers to make what hangs off them."""

    def __init__(self) -> None:
        suffix = new_id().hex[-12:]
        self.suffix = suffix
        self.project = Project(
            id=new_id(),
            slug=f"e2e-overview-reads-{suffix}",
            name=f"e2e overview reads {suffix}",
            context_text="",
            context_paths=(),
            env_vars_enc=(),
            log_prompt_content=False,
            created_at=AT,
            updated_at=AT,
        )
        self.repository = Repository(
            id=new_id(),
            project_id=self.project.id,
            slug=f"hub-{suffix}",
            url=f"https://example.invalid/hub-{suffix}.git",
            default_branch="main",
            install_command="",
            quality_gate_command="",
            unit_test_command="",
            test_globs=(),
            package_manager="uv",
            clone_check=CloneCheck(status="ok", at=AT, output="", bmad_version="6.11.0"),
            created_at=AT,
            updated_at=AT,
        )

    def initiative(self, name: str, cancelled_at: datetime | None = None) -> Initiative:
        return Initiative(
            id=new_id(),
            project_id=self.project.id,
            repository_id=self.repository.id,
            slug=f"{name.lower().replace(' ', '-')}-{self.suffix}",
            name=name,
            first_message="seeded by the e2e overview reads scenario",
            sequence=_sequence(),
            created_at=AT,
            cancelled_at=cancelled_at,
        )

    def run(self, status: Any, label: str = "", **park: Any) -> Run:
        return Run(
            id=new_id(),
            project_id=self.project.id,
            repository_id=self.repository.id,
            template_name="e2e/build",
            template_version=1,
            inputs={"base_branch": "main"},
            status=status,
            label=label,
            budget_usd=None,
            created_at=AT,
            started_at=AT,
            **park,
        )

    @staticmethod
    def row(run: Run, seq: int, path: str, status: Any, story: str | None) -> StepRun:
        return StepRun(
            id=new_id(),
            run_id=run.id,
            seq=seq,
            path=path,
            label=f"label of {path}",
            kind="agent",
            gate="liveness",
            status=status,
            frame=path.rpartition(".")[0],
            story_id=story,
        )


def _seed_base(uow: SQLAlchemyUnitOfWork, seeded: Seeded) -> None:
    SQLAlchemyProjectRepository(uow.session).add(seeded.project)
    uow.session.flush()
    SQLAlchemyRepositoryRepository(uow.session).add(seeded.repository)
    uow.session.flush()


def _end(session_factory: Any, *run_ids: UUID) -> None:
    with SQLAlchemyUnitOfWork(session_factory) as uow:
        uow.session.execute(END_RUNS, {"ids": list(run_ids)})
        uow.commit()


def _listed(body: dict[str, Any], run_id: UUID) -> dict[str, Any] | None:
    return next((r for r in body["runs"] if r["id"] == str(run_id)), None)


def test_overview_refuses_a_missing_or_wrong_bearer(client: httpx.Client) -> None:
    """CAP-1: without the credential the overview is a 401, byte-identical whatever was sent.

    A fresh random value is never the login nor the read token. An empty bearer is not
    sendable here (httpx refuses the trailing space); `tests/unit/test_read_token.py` covers it.
    """
    missing = client.get(OVERVIEW)
    wrong = client.get(OVERVIEW, headers={"Authorization": f"Bearer {new_id().hex}"})

    assert missing.status_code == HTTP_UNAUTHORIZED
    assert missing.headers["content-type"].startswith("application/problem+json")
    assert wrong.status_code == HTTP_UNAUTHORIZED
    assert wrong.content == missing.content


def test_open_runs_steps_and_park_from_the_database(
    api: httpx.Client, session_factory: Any
) -> None:
    """CAP-2, A-3, A-4: running rows with their open attempt; the park dated by its records."""
    seeded = Seeded()
    running = seeded.run("running", label="fix: e2e port leak")
    parked = seeded.run(
        "needs_you",
        park_kind="verify_failed",
        park_path="stories[0].verify",
        park_reason="Review found a contract mismatch",
    )
    waiting = seeded.run("needs_you", park_kind="dependency", park_path=None, park_reason="")
    finished = seeded.run("done")
    live = Seeded.row(running, 1, "stories[0].build", "running", "4")
    since = AT + timedelta(minutes=38)

    with SQLAlchemyUnitOfWork(session_factory) as uow:
        _seed_base(uow, seeded)
        runs = SQLAlchemyRunRepository(uow.session)
        for run in (running, parked, waiting, finished):
            runs.add(run)
        uow.session.flush()
        steps = SQLAlchemyStepRunRepository(uow.session)
        steps.add_many(
            [
                Seeded.row(running, 0, "stories[0].plan", "done", "4"),
                live,
                Seeded.row(parked, 0, "stories[0].verify", "blocked", "1"),
                Seeded.row(finished, 0, "stories[0].build", "done", "1"),
            ]
        )
        uow.session.flush()
        attempts = SQLAlchemyAttemptRepository(uow.session)
        attempts.add(
            Attempt(
                id=new_id(),
                run_id=running.id,
                step_run_id=live.id,
                n=1,
                status="error",
                harness="claude",
                model="old-model",
                started_at=AT,
                ended_at=AT + timedelta(minutes=1),
            )
        )
        attempts.add(
            Attempt(
                id=new_id(),
                run_id=running.id,
                step_run_id=live.id,
                n=2,
                status="running",
                harness="claude",
                model="claude-opus-5-5",
                started_at=AT + timedelta(minutes=2),
            )
        )
        uow.session.flush()
        records = SQLAlchemyGateRecordRepository(uow.session)
        for at, event in (
            (AT, "verify_failed"),
            (since, "verify_failed"),
            (since + timedelta(minutes=5), "start"),
        ):
            records.add(
                GateRecord(
                    id=new_id(),
                    run_id=parked.id,
                    at=at,
                    path="stories[0].verify",
                    event=event,
                    actor="machine",
                )
            )
        uow.commit()

    try:
        response = api.get(OVERVIEW)
    finally:
        _end(session_factory, running.id, parked.id, waiting.id)

    assert response.status_code == HTTP_OK, response.text
    body = response.json()
    assert _listed(body, finished.id) is None

    open_run = _listed(body, running.id)
    assert open_run is not None
    assert open_run["status"] == "running"
    assert open_run["label"] == "fix: e2e port leak"
    assert open_run["park"] is None
    assert open_run["steps"] == [
        {
            "path": "stories[0].build",
            "label": "label of stories[0].build",
            "kind": "agent",
            "story_id": "4",
            "story_title": None,
            "model": "claude-opus-5-5",
            "started_at": _iso(AT + timedelta(minutes=2)),
        }
    ]

    stopped = _listed(body, parked.id)
    assert stopped is not None
    assert stopped["status"] == "needs_you"
    assert stopped["label"] == "main"
    assert stopped["steps"] == []
    assert stopped["park"] == {
        "step_path": "stories[0].verify",
        "step_label": "label of stories[0].verify",
        "since": _iso(since),
        "reason": "Review found a contract mismatch",
    }

    blocked_on = _listed(body, waiting.id)
    assert blocked_on is not None
    assert blocked_on["park"] == {
        "step_path": None,
        "step_label": None,
        "since": None,
        "reason": None,
    }


def test_cancelled_initiatives_are_left_out(api: httpx.Client, session_factory: Any) -> None:
    """A-1: the stored `cancelled_at` filters; no initiative carries a status."""
    seeded = Seeded()
    kept = seeded.initiative("Kept initiative")
    dropped = seeded.initiative("Dropped initiative", cancelled_at=AT + timedelta(hours=1))

    with SQLAlchemyUnitOfWork(session_factory) as uow:
        _seed_base(uow, seeded)
        initiatives = SQLAlchemyInitiativeRepository(uow.session)
        initiatives.add(kept)
        initiatives.add(dropped)
        uow.commit()

    response = api.get(OVERVIEW)

    assert response.status_code == HTTP_OK, response.text
    listed = {i["id"]: i for i in response.json()["initiatives"]}
    assert str(dropped.id) not in listed
    assert listed[str(kept.id)] == {
        "id": str(kept.id),
        "project_id": str(seeded.project.id),
        "name": "Kept initiative",
        "slug": kept.slug,
        "created_at": _iso(AT),
        "epics": [],
    }
