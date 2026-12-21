"""`GET /api/v1/overview` against the real database (initiative orchestrator-garden-dashboard,
story 1.2, 2026-12-21; SPEC CAP-2, ARCHITECTURE.md G-3).

The rules are settled over the shared fakes by `tests/unit/test_overview_use_case.py`. What
only Postgres settles is that the adapters behind the one read serve the same counts the
trajectory rows hold and the same cost `GET /runs/{id}/metrics` serves for an open Run.

There is no public write for a trajectory row or a step row (AD-19), so the scenario seeds
them through the repositories on a Project, Repository and initiative of its own. The open
Run it seeds holds no engine reference, so the walker never takes it, and the test ends it
before it returns.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any
from uuid import UUID

import httpx
import pytest
from sqlalchemy import text

from orchestrator.domain.entities.attempt import Attempt
from orchestrator.domain.entities.facts import GatewayRead
from orchestrator.domain.entities.initiative import FrozenSequence, FrozenWorkflow, Initiative
from orchestrator.domain.entities.project import Project
from orchestrator.domain.entities.project_package import GateWords, StepDecl
from orchestrator.domain.entities.repository import CloneCheck, Repository
from orchestrator.domain.entities.run import Run
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.entities.trajectory import GateResults, Trajectory
from orchestrator.domain.ids import new_id
from orchestrator.infrastructure.db import (
    SQLAlchemyAttemptRepository,
    SQLAlchemyGatewayReadRepository,
    SQLAlchemyInitiativeRepository,
    SQLAlchemyProjectRepository,
    SQLAlchemyRepositoryRepository,
    SQLAlchemyRunRepository,
    SQLAlchemyStepRunRepository,
    SQLAlchemyTrajectoryRepository,
    SQLAlchemyUnitOfWork,
    create_engine_from,
    create_session_factory,
)
from orchestrator.infrastructure.settings import Settings

HTTP_OK = 200
OVERVIEW = "/api/v1/overview"
RUNS = "/api/v1/runs"
BUILD_POSITION = 1
CENT = Decimal("0.01")
AT = datetime(2026, 12, 21, 9, 0, tzinfo=UTC)
END_OPEN_RUN = text("update public.run set status = 'done', ended_at = now() where id = :id")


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


def _sequence() -> FrozenSequence:
    talk = StepDecl(
        id="intake",
        kind="conversation",
        skill="s",
        persona="analyst",
        file="PRD.md",
        writes=("SPEC.md",),
    )
    spec = FrozenWorkflow(
        workflow="spec",
        template="e2e/spec",
        version=1,
        type="interactive",
        shown_as="workflow",
        steps=(talk,),
    )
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
        workflows=(spec, build),
        gate=GateWords(pass_words=("pass",), fail_words=("fail",), owners_key="owners"),
        status_map={"done": "done"},
    )


class Seeded:
    """The test's own Project, Repository, initiative, build Run and open Run."""

    def __init__(self) -> None:
        suffix = new_id().hex[-12:]
        self.project = Project(
            id=new_id(),
            slug=f"e2e-overview-{suffix}",
            name=f"e2e overview {suffix}",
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
        self.initiative = Initiative(
            id=new_id(),
            project_id=self.project.id,
            repository_id=self.repository.id,
            slug=f"overview-{suffix}",
            name="Overview e2e",
            first_message="seeded by the e2e overview scenario",
            sequence=_sequence(),
            created_at=AT,
        )
        self.build = self._run("done", BUILD_POSITION, AT)
        self.open = self._run("running", None, AT + timedelta(minutes=1))

    def _run(self, status: Any, position: int | None, created_at: datetime) -> Run:
        initiative = self.initiative.id if position is not None else None
        return Run(
            id=new_id(),
            project_id=self.project.id,
            repository_id=self.repository.id,
            template_name="e2e/build",
            template_version=1,
            inputs={"base_branch": "main"},
            status=status,
            budget_usd=None,
            initiative_id=initiative,
            initiative_round=1 if position is not None else None,
            initiative_position=position,
            created_at=created_at,
            started_at=created_at,
        )

    def rows(self) -> list[StepRun]:
        rows: list[StepRun] = []
        stories = [(0, ["1.1", "1.2", "1.3"]), (1, ["2.1", "2.2"])]
        for epic, ids in stories:
            for index, story in enumerate(ids):
                rows.append(
                    self.row(self.build, len(rows), f"epics[{epic}].stories[{index}]", story)
                )
        return rows

    def row(self, run: Run, seq: int, frame: str, story: str | None) -> StepRun:
        return StepRun(
            id=new_id(),
            run_id=run.id,
            seq=seq,
            path=f"{frame}.build",
            label=f"build {story}",
            kind="agent",
            gate="liveness",
            status="done",
            frame=frame,
            story_id=story,
        )

    def trajectory(self, frame: str, story: str) -> Trajectory:
        return Trajectory(
            id=new_id(),
            run_id=self.build.id,
            project_id=self.project.id,
            repository_id=self.repository.id,
            story_id=story,
            epic_index=0,
            frame=frame,
            gate_results=GateResults(build="liveness", verify="done", commit_guard="done"),
            recorded_at=AT,
        )


def _seed(session_factory: Any, seeded: Seeded) -> None:
    with SQLAlchemyUnitOfWork(session_factory) as uow:
        session = uow.session
        SQLAlchemyProjectRepository(session).add(seeded.project)
        session.flush()
        SQLAlchemyRepositoryRepository(session).add(seeded.repository)
        session.flush()
        SQLAlchemyInitiativeRepository(session).add(seeded.initiative)
        session.flush()
        runs = SQLAlchemyRunRepository(session)
        runs.add(seeded.build)
        runs.add(seeded.open)
        session.flush()
        steps = SQLAlchemyStepRunRepository(session)
        steps.add_many(seeded.rows())
        open_row = seeded.row(seeded.open, 0, "stories[0]", "4")
        steps.add_many([open_row])
        session.flush()
        attempt = Attempt(
            id=new_id(),
            run_id=seeded.open.id,
            step_run_id=open_row.id,
            n=1,
            status="done",
            harness="claude",
            started_at=AT,
            ended_at=AT + timedelta(minutes=2),
        )
        SQLAlchemyAttemptRepository(session).add(attempt)
        session.flush()
        read = GatewayRead(
            id=new_id(),
            attempt_id=attempt.id,
            run_id=seeded.open.id,
            read_at=AT + timedelta(minutes=3),
            trigger="attempt_end",
            provisional=False,
            usd=Decimal("1.7025"),
        )
        SQLAlchemyGatewayReadRepository(session).add(read, ())
        session.flush()
        trajectories = SQLAlchemyTrajectoryRepository(session)
        trajectories.add(seeded.trajectory("epics[0].stories[0]", "1.1"))
        trajectories.add(seeded.trajectory("epics[0].stories[2]", "1.3"))
        trajectories.add(seeded.trajectory("epics[1].stories[1]", "2.2"))
        uow.commit()


def _end(session_factory: Any, run_id: UUID) -> None:
    with SQLAlchemyUnitOfWork(session_factory) as uow:
        uow.session.execute(END_OPEN_RUN, {"id": run_id})
        uow.commit()


def _headline(api: httpx.Client, run_id: UUID) -> str | None:
    response = api.get(f"{RUNS}/{run_id}/metrics")
    assert response.status_code == HTTP_OK, response.text
    item = next(
        (
            i
            for i in response.json()["items"]
            if i["metric_id"] == "cost.gateway" and i["scope_type"] == "run"
        ),
        None,
    )
    if item is None or item["value_num"] is None:
        return None
    return str(Decimal(item["value_num"]).quantize(CENT, rounding=ROUND_HALF_UP))


def test_counts_and_cost_from_the_database(api: httpx.Client, session_factory: Any) -> None:
    seeded = Seeded()
    _seed(session_factory, seeded)
    try:
        response = api.get(OVERVIEW)
        assert response.status_code == HTTP_OK, response.text
        body = response.json()
        headline = _headline(api, seeded.open.id)
    finally:
        _end(session_factory, seeded.open.id)

    assert body["overview_contract"] == 1
    initiative = next(i for i in body["initiatives"] if i["id"] == str(seeded.initiative.id))
    assert [(e["frame"], e["stories_done"], e["stories_total"]) for e in initiative["epics"]] == [
        ("epics[0]", 2, 3),
        ("epics[1]", 1, 2),
    ]
    run = next(r for r in body["runs"] if r["id"] == str(seeded.open.id))
    assert run["cost_usd"] == headline
    assert run["cost_usd"] is not None
    assert run["label"] == "main"
    assert run["initiative_id"] is None
    assert {"id": str(seeded.project.id), "name": seeded.project.name} in body["projects"]
