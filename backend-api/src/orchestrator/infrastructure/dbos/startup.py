"""Building the durable engine, and launching it inside the application's start-up step.

**Why the launch is here and not beside `uvicorn.run`.** Operations puts it after the
migrations and the seeds and before the server binds, and `main.run_migrations` is the one
name that start-up step has: `tests/unit/test_migrations.py` proves "migrate before bind" by
replacing that function wholesale, so anything a unit test drives that sits *outside* it —
in `main()`, in the lifespan, anywhere — runs for real against a database that is not there
(AD-18). Putting the launch inside it makes the whole start-up step one replaceable name.

**Why it is guarded.** `tests/unit/test_main_templates_seed.py` calls the real
`main.run_migrations` with its three collaborators stubbed, so a fourth that opened a
connection would fail that test too. `serving` is the answer and it is not a trick: an
engine is launched only while a composition root is actually serving with one, which is
exactly the length of `uvicorn.run`. A process that never got that far — every unit test —
has nothing to launch, and says so by having nothing registered.

**Why the kind modules are imported here, and not by `application/steps/__init__.py`
itself.** (`agent` is in the list for the same reason and one of its own: importing it is
what registers the executor at all.) Each `steps/<kind>.py` module's own `register(...)`
call is what fills the registry (AD-9), but `checkpoint.py` and `shell.py` need constants from
`application/templates/`, and those modules import `application/steps` right back for
`KIND_META` — importing them *from inside* the package would be the cycle that makes.
Importing them here instead works because this module is a full layer above `application/`
(AD-2): by the time anything reaches this import, `application.steps` has always already
finished, whichever module happened to need it first.
"""

from __future__ import annotations

from collections.abc import Iterator
from contextlib import AbstractContextManager, contextmanager
from functools import partial

import httpx

from orchestrator.application.steps import StepPorts
from orchestrator.application.steps import agent as _agent  # noqa: F401
from orchestrator.application.steps import bmad_install as _bmad_install  # noqa: F401
from orchestrator.application.steps import checkpoint as _checkpoint  # noqa: F401
from orchestrator.application.steps import conversation as _conversation  # noqa: F401
from orchestrator.application.steps import git_branch_delete as _git_branch_delete  # noqa: F401
from orchestrator.application.steps import git_commit as _git_commit  # noqa: F401
from orchestrator.application.steps import git_merge as _git_merge  # noqa: F401
from orchestrator.application.steps import git_push as _git_push  # noqa: F401
from orchestrator.application.steps import git_submodule as _git_submodule  # noqa: F401
from orchestrator.application.steps import git_sync as _git_sync  # noqa: F401
from orchestrator.application.steps import git_worktree as _git_worktree  # noqa: F401
from orchestrator.application.steps import issue_read as _issue_read  # noqa: F401
from orchestrator.application.steps import metrics_analyse as _metrics_analyse  # noqa: F401
from orchestrator.application.steps import plan_check as _plan_check  # noqa: F401
from orchestrator.application.steps import pr_link as _pr_link  # noqa: F401
from orchestrator.application.steps import pr_merge as _pr_merge  # noqa: F401
from orchestrator.application.steps import pr_open as _pr_open  # noqa: F401
from orchestrator.application.steps import shell as _shell  # noqa: F401
from orchestrator.application.use_cases.dependency_sweep import sweep_dependency_waiting
from orchestrator.application.use_cases.initiative_advance import sweep_advances
from orchestrator.application.use_cases.instance_hold import release_hold
from orchestrator.application.use_cases.metric_calculations import sweep_calculations
from orchestrator.application.use_cases.session_sweep import sweep_session_turns
from orchestrator.application.use_cases.session_turn import TurnPorts
from orchestrator.application.use_cases.upgrade_reopen import reopen_after_upgrade
from orchestrator.domain.ports.chat import ChatChannelFactory
from orchestrator.domain.ports.git import Git
from orchestrator.infrastructure.analysis.scratch_sweep import sweep_analysis_scratch
from orchestrator.infrastructure.analysis.wiring import build_analysis
from orchestrator.infrastructure.clock import SystemClock
from orchestrator.infrastructure.crypto import FernetCrypto
from orchestrator.infrastructure.db.environment import read_run_environment
from orchestrator.infrastructure.db.harness_readiness import readiness_evaluate_hook
from orchestrator.infrastructure.db.project_values import project_log_values
from orchestrator.infrastructure.db.repositories import SQLAlchemyInstanceHoldRepository
from orchestrator.infrastructure.db.run_finished import run_finished_hook
from orchestrator.infrastructure.db.run_status import DbRunStatus
from orchestrator.infrastructure.db.writers import (
    SessionFactory,
    SessionUnitOfWork,
    open_calculation_ports,
    open_facts_ports,
    open_record_ports,
    open_spend_ports,
    open_writer_ports,
)
from orchestrator.infrastructure.dbos.adapter import DbosWorkflowEngine
from orchestrator.infrastructure.dbos.advance_ports import open_advance_ports
from orchestrator.infrastructure.dbos.config import engine_config
from orchestrator.infrastructure.dbos.facade import RealEngine
from orchestrator.infrastructure.dbos.initiative_ports import open_initiative_ports
from orchestrator.infrastructure.dbos.step_close import step_close_ports
from orchestrator.infrastructure.dbos.walker import WalkerDeps
from orchestrator.infrastructure.facts_jobs import facts_jobs
from orchestrator.infrastructure.gateway import build_gateway
from orchestrator.infrastructure.github import GitHubRest
from orchestrator.infrastructure.harness import build_harness_env, build_harnesses
from orchestrator.infrastructure.harness.facts import build_log_facts
from orchestrator.infrastructure.jobs import scheduled_jobs
from orchestrator.infrastructure.notify import build_notifier
from orchestrator.infrastructure.process import RealProcessRunner
from orchestrator.infrastructure.process.logs import RealLogReader, log_secrets
from orchestrator.infrastructure.process.step_log import FsStepLog
from orchestrator.infrastructure.settings import Settings
from orchestrator.infrastructure.skill_catalog import FsSkillCatalog
from orchestrator.infrastructure.terminal_jobs import CHAT_SLOT, current_chat, engine_jobs
from orchestrator.infrastructure.tracing import build_tracer
from orchestrator.infrastructure.workspace import FsWorkspace

#: `LiteLLMSpend`'s own client timeout (5.7): httpx's 5 s default is tight for a paginated
#: `/spend/logs/v2` read the tail blocks on after every agent attempt, so this is explicit
#: and a little more generous — long enough for a slow proxy, short enough that a budget
#: read never holds a row up the way a hung harness process would.
SPEND_TIMEOUT_SECONDS = 10.0

#: One entry per engine this process is serving with, for as long as it is serving: the
#: engine itself, and the two adapters `schedule_jobs` needs to build the jobs' own ports —
#: `None` for a caller that only ever passed the engine (every test below `serving`'s own,
#: predating this story), which is exactly the shape that registers no job at all. A list
#: rather than a rebound name so `serving` needs no `global`: what matters is that it is
#: empty in any process that is not serving, and that it empties itself again on the way out.
_SERVING: list[tuple[DbosWorkflowEngine, SessionFactory | None, Git | None]] = []


def walker_deps(
    settings: Settings,
    session_factory: SessionFactory,
    git: Git,
    engine_ref: list | None = None,
) -> WalkerDeps:
    """What the walker's steps run on: a session per step, the executors' ports, the deadline.

    Its own function so the wiring is assertable. Every value here comes from the typed
    settings (AD-20), and `HUMAN_WAIT_SECONDS` reaches the walker's `recv` through this
    object and nowhere else. `workspace=FsWorkspace` passes the class itself, not an
    instance: `StepPorts.workspace` is a factory a row calls with its own `cwd`
    (`application/steps/context.py`'s own docstring says why one static `Workspace` cannot
    be right for every Run). `read_environment` is bound to the session factory and to
    `BMAD_VERSION` the same way, and opens nothing until a step calls it (4.8).

    The `agent` kind's three ports are built here too (5.4). The `ProcessRunner` is bound to
    a name first because the harness registry must start its processes through the *same*
    runner the walker holds — AD-14 wants one object able to kill every group this process
    started, and two instances would be two answers. `crypto` reaches the environment reader
    as a factory for the reason that module's docstring gives: `FernetCrypto` refuses the
    contract's placeholder key at construction, and every unit test that builds these deps
    passes exactly that placeholder. `logs` is the same `RealLogReader` the Run detail reads
    an attempt's tail with (SPEC CAP-12); the walker uses it to resolve the last lines of a
    failed `verify` row's log for the Story the redispatch hands back (FR-10). `spend_writes`
    (5.7) is its own scope for the same reason `attempt_writes` cannot serve it: the budget
    read needs `runs`/`steps`, which the agent kind's own writes may never touch (AD-8).
    `build_gateway` produces the adapter once here, over one shared `httpx.Client` with an
    explicit timeout — `SPEND_TIMEOUT_SECONDS` — rather than httpx's own 5 s default; when
    the gateway is off, `DisabledGateway` never calls the client. `open_ports` (`apply_step_
    result`'s own scope) carries `git` too (5.9): `record_trajectory` reads the committed
    story file and `HEAD` through it, and needs no adapter `attempt_writes` does not already
    have wired elsewhere.

    `engine_ref` is a late-binding list: it is empty when `walker_deps` is called (the
    engine does not exist yet), and `build_engine` appends the engine after construction so
    the `open_ports` closure can read `engine_ref[0]` on every later call (story 5-4).
    `None` keeps every test that calls `walker_deps` directly working unchanged.
    """
    runner = RealProcessRunner()
    pending_analysis, calculating_analysis = build_analysis(settings, session_factory, git, runner)
    gateway = build_gateway(
        settings, httpx.Client(base_url=settings.litellm_base_url, timeout=SPEND_TIMEOUT_SECONDS)
    )

    notifier = build_notifier(settings)
    run_values = project_log_values(session_factory, settings)

    def open_ports() -> AbstractContextManager[object]:
        engine = engine_ref[0] if engine_ref else None
        return open_writer_ports(
            session_factory, git=git, engine=engine, notifier=notifier, run_values=run_values
        )

    return WalkerDeps(
        open_ports=open_ports,
        step_ports=StepPorts(
            git=git,
            clock=SystemClock(),
            work_dir=str(settings.work_dir),
            process=runner,
            workspace=FsWorkspace,
            tracer=build_tracer(settings),
            harnesses=build_harnesses(settings, runner),
            harness_env=build_harness_env(settings),
            attempt_writes=partial(open_writer_ports, session_factory),
            logs=RealLogReader(log_secrets(settings)).for_runs(
                project_log_values(session_factory, settings)
            ),
            step_log=FsStepLog(str(settings.work_dir), log_secrets(settings)),
            spend_writes=partial(open_spend_ports, session_factory, gateway),
            facts_writes=partial(
                open_facts_ports,
                session_factory,
                build_log_facts(settings, project_log_values(session_factory, settings)),
                subscription_auth=settings.claude_subscription_auth,
            ),
            record_writes=partial(open_record_ports, session_factory),
            analysis=pending_analysis,
            # read at dispatch time: a Run planned before the instance changed must still park
            # rather than let a harness improvise on an unresolvable skill name
            skill_catalog=FsSkillCatalog(settings.agent_home),
            github=GitHubRest(settings.github_token.get_secret_value()),
            run_status=DbRunStatus(session_factory),
        ),
        human_wait_seconds=settings.human_wait_seconds,
        read_environment=partial(
            read_run_environment,
            session_factory,
            settings.bmad_version,
            crypto=partial(FernetCrypto, settings.orchestrator_secret_key.get_secret_value()),
        ),
        run_finished=partial(
            run_finished_hook, session_factory, git, settings.work_dir, settings.bmad_version
        ),
        advance_writes=partial(open_advance_ports, session_factory, settings, git, engine_ref),
        calculation_writes=partial(
            open_calculation_ports,
            session_factory,
            gateway,
            build_log_facts(settings, project_log_values(session_factory, settings)),
            analysis=calculating_analysis,
        ),
        on_terminal=partial(
            readiness_evaluate_hook,
            session_factory,
            git,
            build_tracer(settings),
            gateway,
            settings.work_dir,
        ),
    )


def build_engine(
    settings: Settings, session_factory: SessionFactory, git: Git
) -> DbosWorkflowEngine:
    """The durable `WorkflowEngine`, wired to the walker's ports. Opens no connection.

    Uses a late-binding `engine_ref` list to break the circular dependency: `walker_deps`
    needs the engine (for `_enqueue_dependents`), but the engine is not built until
    `walker_deps` is ready. The list is empty when `walker_deps` is called; the engine is
    appended after construction so every later `open_ports()` call sees it (story 5-4).
    """
    engine_holder: list[DbosWorkflowEngine] = []
    deps = walker_deps(settings, session_factory, git, engine_ref=engine_holder)
    engine = DbosWorkflowEngine(engine_config(settings), RealEngine(), deps)
    engine_holder.append(engine)
    return engine


@contextmanager
def serving(
    engine: DbosWorkflowEngine,
    session_factory: SessionFactory | None = None,
    git: Git | None = None,
    chat: ChatChannelFactory | None = None,
) -> Iterator[DbosWorkflowEngine]:
    """Name the engine the start-up step is to launch, for the length of the server's life.

    `session_factory` and `git` are optional, and only `main()`'s own call passes them: it
    is what lets `schedule_jobs` build the two jobs' own ports from the app's adapters
    rather than a fresh connection pool, while every test that calls `serving(engine)` with
    the engine alone keeps working unchanged — it never reaches `schedule_jobs` either way.

    `chat` goes in `terminal_jobs.CHAT_SLOT` for as long as this block runs, and `chat_poll`
    reads it there on every fire; a fire after this block has exited does nothing.
    """
    entry = (engine, session_factory, git)
    _SERVING.append(entry)
    if chat is not None:
        CHAT_SLOT.append(chat)
    try:
        yield engine
    finally:
        # remove, not clear: a second block would otherwise unregister an engine it never
        # named. Nothing nests one today; this costs nothing and does not have to be read
        # twice to be sure of that.
        _SERVING.remove(entry)
        if chat is not None:
            CHAT_SLOT.remove(chat)


def launch_engine() -> None:
    """Launch the engine this process is serving with, if it is serving with one.

    A hold outlives no start: every hold row is deleted before the engine can run a step. The
    analysis scratch is swept before the launch too, so no recovered step can start an analysis
    beside a leftover folder. An engine without `walker_deps` is a test double."""
    for engine, session_factory, _git in _SERVING:
        if session_factory is not None:
            session = session_factory()
            try:
                release_hold(SQLAlchemyInstanceHoldRepository(session), SessionUnitOfWork(session))
            finally:
                session.close()
        deps = getattr(engine, "walker_deps", None)
        if deps is not None:
            sweep_analysis_scratch(deps.step_ports.work_dir)
        engine.launch()


def schedule_jobs(settings: Settings) -> None:
    """Register the two scheduled jobs (SPEC CAP-11) on the engine this process serves with.

    Guarded the way `launch_engine` is guarded: a process that is not serving (every unit
    test) has nothing in `_SERVING`, so the loop body never runs and nothing here opens a
    session or touches git. A `serving(engine)` call with no adapters — `test_dbos_startup.py`'s
    own, which predates this story — registers nothing either, for the same reason a real
    schedule needs a real `session_factory` and a real `Git` to build its jobs from.
    """
    for engine, session_factory, git in _SERVING:
        if session_factory is None or git is None:
            continue
        for name, cron, job in scheduled_jobs(settings, session_factory, git):
            engine.schedule(name, cron, job)


def _reopen_upgraded(
    settings: Settings,
    session_factory: SessionFactory,
    git: Git | None,
    engine: DbosWorkflowEngine,
) -> None:
    if git is None:
        return
    with open_initiative_ports(session_factory, settings, git, engine) as ports, ports.uow:
        reopen_after_upgrade(ports)


def dependency_startup_sweep(settings: Settings) -> None:
    """Re-enqueue or park dependency-waiting Runs that lost their resolution in a crash.

    Called once after `launch_engine()` in `main.run_migrations`. Iterates `_SERVING` —
    a no-op when the process is not serving (every unit test) — and for each real serving
    entry opens a DB session, runs `sweep_dependency_waiting`, then closes it. Idempotent:
    runs that were already enqueued are invisible to `list_dependents` (story 5-4, AD-12).

    The senior session turns a crash left open are swept next, in the same scope (AD-23).
    The conversations an upgrade cancelled are reopened last, after the advance sweep.
    """
    for engine, session_factory, git in _SERVING:
        if session_factory is None:
            continue
        with open_writer_ports(
            session_factory, engine=engine, notifier=build_notifier(settings)
        ) as ports:
            sweep_dependency_waiting(ports, engine)
            held = engine.held_session_turns()
            deps = engine.walker_deps
            turn_ports = TurnPorts(
                writers=ports,
                step=deps.step_ports,
                read_environment=deps.read_environment,
                signal=step_close_ports(ports, engine),
            )
            sweep_session_turns(turn_ports, engine, held)
        if engine.walker_deps.calculation_writes is not None:
            with engine.walker_deps.calculation_writes() as scope:
                sweep_calculations(
                    scope.calculations, scope.uow, scope.clock, engine, engine.held_calculations()
                )
        if engine.walker_deps.advance_writes is not None:
            with engine.walker_deps.advance_writes() as advance_scope:
                sweep_advances(advance_scope, engine, engine.held_advances())
            _reopen_upgraded(settings, session_factory, git, engine)


def schedule_engine_jobs(settings: Settings) -> None:
    """Register the scheduled jobs that signal a Run through the engine (SPEC CAP-7, FR-21).

    A second registration function beside `schedule_jobs`, and not a third entry in it, for a
    reason that is about arguments rather than tidiness: `infrastructure/jobs.py::
    scheduled_jobs(settings, session_factory, git)` is never handed a `WorkflowEngine`, and
    `terminal_poll` needs one — its whole output is a `signal_run` call, and `SignalPorts`
    takes the engine. `_SERVING` is where the engine already is, so this is where the job that
    needs it is built.

    Guarded exactly as `schedule_jobs` is guarded: a process that is not serving (every unit
    test) has nothing in `_SERVING`, and a `serving(engine)` call with no adapters registers
    nothing, because a real schedule needs a real session factory and a real `Git`.
    """
    for engine, session_factory, git in _SERVING:
        if session_factory is None or git is None:
            continue
        for name, cron, job in engine_jobs(
            settings, session_factory, git, engine, chat=current_chat()
        ):
            engine.schedule(name, cron, job)


def schedule_facts_jobs(settings: Settings) -> None:
    """Register the facts sweep, guarded exactly as `schedule_jobs` is."""
    for engine, session_factory, _git in _SERVING:
        if session_factory is None:
            continue
        for name, cron, job in facts_jobs(settings, session_factory):
            engine.schedule(name, cron, job)
