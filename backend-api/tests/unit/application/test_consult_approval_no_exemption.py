"""A senior's approval of an existing file outside the frozen set exempts nothing (issue #71,
Operator decision 2027-01-01, review of PR #149).

The approval reaches the agent and the `senior_accept` record in full, but only the approved
files of the frozen set go into `run.frame_accepts`: the merge-edit and push checks protect
every existing test matching `test_globs` and subtract the row's accepts, so an unfrozen file
there would stop being checked. The existence check of such a file reads nothing and follows
no link, and it looks at the Run's worktree root.
"""

from __future__ import annotations

from dataclasses import replace
from pathlib import Path

from orchestrator.application.rules.protected_paths import accepted_for
from orchestrator.application.steps.agent_consult_review import approval_error
from orchestrator.application.steps.git_merge import FROM_KEY
from orchestrator.application.steps.git_merge import KIND as MERGE_KIND
from orchestrator.application.steps.git_merge_edits import protected as merge_protected
from orchestrator.application.steps.git_push import GitPushExecutor
from orchestrator.domain.entities.run import Run
from orchestrator.domain.values import Consult, StepResult
from tests.unit.application.consult_fixtures import QUESTION, a_consult_world
from tests.unit.application.steps.agent_fixtures import WORKTREE
from tests.unit.application.test_consult_apply import BUILD, apply
from tests.unit.application.test_consult_approval_apply import a_consulted_world
from tests.unit.application.test_consult_approval_run import (
    MEMBER,
    a_hub_world,
    approving,
    run,
    with_anchors,
)
from tests.unit.application.test_consult_approval_unfrozen import refuses, with_files
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.workspace import FakeWorkspace
from tests.unit.initiative_fixtures import a_run
from tests.unit.step_fixtures import DEFAULT_BRANCH, a_context, a_row, a_worktree, an_environment
from tests.unit.test_git_merge_edits import DIFF, FROM_BRANCH, INITIATIVE_RUN
from tests.unit.test_git_push_anchors import INITIATIVE, a_git, merge_row, push_row

FROZEN = "tests/a.py"
UNFROZEN = "tests/old.py"
FRAME = "stories[0]"


# ── the consult result names which approved files are not frozen ─────────────


def test_the_answer_names_the_approved_files_outside_the_frozen_set() -> None:
    world = with_anchors(
        a_consult_world(decision=approving(f"[{FROZEN}, {UNFROZEN}]", reason="story AC 3")),
        frozenset({FROZEN}),
    )

    result = run(with_files(world, UNFROZEN))

    assert result.consult is not None
    assert result.consult.approved_files == (FROZEN, UNFROZEN)
    assert result.consult.unfrozen_files == (UNFROZEN,)


def test_an_answer_approving_only_frozen_files_names_none_unfrozen() -> None:
    world = with_anchors(
        a_consult_world(decision=approving(f"[{FROZEN}]", reason="story AC 3")),
        frozenset({FROZEN}),
    )

    result = run(world)

    assert result.consult is not None
    assert result.consult.approved_files == (FROZEN,)
    assert result.consult.unfrozen_files == ()


# ── applying it: only frozen files are accepted ──────────────────────────────


def an_answer(approved: tuple[str, ...], unfrozen: tuple[str, ...]) -> StepResult:
    return StepResult(
        status="error",
        gate="liveness",
        reason="senior answered: Revise it.",
        consult=Consult(
            kind="blocked",
            question=QUESTION,
            outcome="answer",
            answer="Revise the tests.",
            approved_files=approved,
            unfrozen_files=unfrozen,
            reason="AC 2 changes it",
        ),
    )


def applied(approved: tuple[str, ...], unfrozen: tuple[str, ...]) -> tuple[Run, list[str]]:
    world = a_consulted_world()
    apply(world, an_answer(approved, unfrozen))
    accept = world.records()[0]
    assert accept.event == "senior_accept"
    assert world.events() == ["senior_accept", "senior_answer"]
    assert world.row(BUILD).status == "queued"
    return world.stored_run(), list(accept.payload["files"])


def test_an_unfrozen_approved_file_is_recorded_but_never_accepted() -> None:
    stored, recorded = applied((FROZEN, UNFROZEN), (UNFROZEN,))

    assert recorded == [FROZEN, UNFROZEN]
    assert stored.frame_accepts == {FRAME: (FROZEN,)}
    assert UNFROZEN not in accepted_for(stored.accepted_paths, stored.frame_accepts, FRAME)


def test_an_approval_of_unfrozen_files_only_leaves_the_accepts_untouched() -> None:
    stored, recorded = applied((UNFROZEN,), (UNFROZEN,))

    assert recorded == [UNFROZEN]
    assert stored.frame_accepts == {}


def test_a_frozen_approved_file_is_accepted_as_before() -> None:
    stored, _ = applied((FROZEN,), ())

    assert stored.frame_accepts == {FRAME: (FROZEN,)}


# ── the checks that protect every existing test still see the unfrozen one ───


def merge_edit(path: str, stored: Run) -> StepResult | None:
    row = a_row(kind=MERGE_KIND, with_resolved={FROM_KEY: FROM_BRANCH, "timeout_min": 5})
    git = FakeGit(merge_in_progress=[True], status=[f"M  {path}"], diff=[DIFF, DIFF])
    env = an_environment(
        worktrees=(a_worktree(),),
        run=INITIATIVE_RUN,
        test_globs=("tests/*.py",),
        frame_accepts=stored.frame_accepts,
    )
    ctx = a_context(row.model_copy(update={"frame": FRAME}), git=git, env=env, resume="continue")
    return merge_protected(ctx, Path(WORKTREE))


def push(path: str, stored: Run) -> StepResult:
    row = push_row().model_copy(update={"frame": FRAME})
    env = an_environment(
        worktrees=(a_worktree(branch=DEFAULT_BRANCH, created_branch=False),),
        run=a_run(**INITIATIVE),
        plan_rows=(merge_row(), row),
        test_globs=("tests/**/*.py",),
        frame_accepts=stored.frame_accepts,
    )
    git = a_git(path, head="agent's", source="spec's")
    return GitPushExecutor().execute(a_context(row, git=git, env=env))


def parked(result: StepResult | None) -> bool:
    return result is not None and result.park is not None and result.park.kind == "protected_path"


def test_the_merge_edit_check_still_reports_an_edit_to_the_unfrozen_file() -> None:
    stored, _ = applied((FROZEN, UNFROZEN), (UNFROZEN,))

    assert parked(merge_edit(UNFROZEN, stored))
    assert merge_edit(FROZEN, stored) is None


def test_the_push_check_still_reports_an_edit_to_the_unfrozen_file() -> None:
    stored, _ = applied((FROZEN, UNFROZEN), (UNFROZEN,))

    assert parked(push(UNFROZEN, stored))
    assert push(FROZEN, stored).status == "done"


# ── the existence check reads nothing and follows no link ────────────────────


def test_a_link_is_refused_as_a_link() -> None:
    world = with_anchors(a_consult_world(decision=approving(f"[{UNFROZEN}]", reason="AC 3")))
    with_files(world, UNFROZEN).workspace.links.add(UNFROZEN)

    refuses(world, f"approved file is a link: {UNFROZEN}")


def test_a_file_under_a_linked_folder_is_refused_as_a_link() -> None:
    world = with_anchors(a_consult_world(decision=approving(f"[{UNFROZEN}]", reason="AC 3")))
    with_files(world, UNFROZEN).workspace.links.add("tests")

    refuses(world, f"approved file is a link: {UNFROZEN}")


def test_a_directory_is_refused_as_missing() -> None:
    world = with_anchors(a_consult_world(decision=approving("[tests/sub]", reason="AC 3")))

    refuses(with_files(world, "tests/sub/old.py"), "approved file does not exist: tests/sub")


# ── at the Run's worktree root ───────────────────────────────────────────────


def test_existence_is_checked_at_the_run_worktree_root_not_the_row_tree() -> None:
    """A hub row's own tree is `{worktree}/repos/member`; approvals are spelled from the Run
    worktree root, so that is where the file must be found."""
    world = a_hub_world(approving("[repos/member/tests/old.py]", reason="AC 3"))
    spelled = "repos/member/tests/old.py"
    at_root = FakeWorkspace(files={spelled: "x"})
    at_tree = FakeWorkspace(files={spelled: "x", "tests/old.py": "x"})

    def rooted(files_at_root: bool) -> str | None:
        roots = {WORKTREE: at_root if files_at_root else FakeWorkspace(), MEMBER: at_tree}
        ports = replace(world.ctx.ports, workspace=lambda root: roots[str(root)])
        return approval_error(replace(world.ctx, ports=ports), [spelled])

    assert rooted(files_at_root=True) is None
    assert rooted(files_at_root=False) == f"approved file does not exist: {spelled}"
