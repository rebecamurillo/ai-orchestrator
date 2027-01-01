"""A porcelain path git C-quoted is read as the path it is (issue #130, 2026-12-31; AD-17).

`git status --porcelain` wraps a path holding a space, a `"`, a `\\` or a control character in
double quotes and C-escapes it, `core.quotePath=false` or not. Every parser of that output —
the commit guard's, `protected_paths.uncommitted` / `untracked`, `merge_conflict.unmerged_paths`
— has to read the unquoted path, or `my dir/AGENTS.md` is no anchor and commits unstopped.
"""

from __future__ import annotations

from pathlib import Path

import pytest

from orchestrator.application.rules import protected_paths
from orchestrator.application.rules.merge_conflict import unmerged_paths
from orchestrator.application.rules.protected_paths import FrameAnchors
from orchestrator.application.steps.git_commit import KIND, GitCommitExecutor, _changed
from orchestrator.domain.entities.step_run import StepRun
from orchestrator.domain.ports.git import Change
from orchestrator.domain.values import StepResult
from tests.unit.fakes.git import FakeGit
from tests.unit.step_fixtures import WORKTREE, a_context, a_row

QUOTED_ANCHOR = '"my dir/AGENTS.md"'
ANCHOR = "my dir/AGENTS.md"


def a_commit_row() -> StepRun:
    return a_row(
        kind=KIND,
        with_resolved={"message": "story 1-1: thing (orchestrator)"},
        path="stories[0].commit-guard",
    )


def test_the_commit_guard_parks_on_an_agents_file_in_a_folder_whose_name_holds_a_space() -> None:
    git = FakeGit(status=[""], status_ignoring_submodules=[f"A  {QUOTED_ANCHOR}\n"])
    rule = FrameAnchors(git=FakeGit(), worktree=Path(WORKTREE), anchors=frozenset())
    context = a_context(a_commit_row(), git=git, protected_paths=rule)

    result = GitCommitExecutor().execute(context)

    assert result.status == "error"
    assert result.park is not None
    assert result.park.kind == "protected_path"
    assert result.payload == {"hits": [{"path": ANCHOR}]}
    assert git.called("commit") == []


def test_an_untracked_quoted_path_is_an_addition_of_the_unquoted_path() -> None:
    assert protected_paths.uncommitted(f"?? {QUOTED_ANCHOR}\n") == (
        Change(path=ANCHOR, kind="added"),
    )


def test_an_uncommitted_agents_file_in_a_spaced_folder_is_a_protected_hit() -> None:
    changed = protected_paths.uncommitted(f"?? {QUOTED_ANCHOR}\n")

    hits = protected_paths.check(changed, frozenset(), ())

    assert [hit.path for hit in hits] == [ANCHOR]


@pytest.mark.parametrize(
    ("line", "path"),
    [
        ('?? "a\\"b.md"', 'a"b.md'),
        ('?? "back\\\\slash.md"', "back\\slash.md"),
        ('?? "t\\tx"', "t\tx"),
        ('?? "new\\nline"', "new\nline"),
        ('?? "\\303\\251.md"', "é.md"),
    ],
)
def test_a_c_escaped_path_is_read_with_its_escapes_decoded(line: str, path: str) -> None:
    assert protected_paths.uncommitted(line) == (Change(path=path, kind="added"),)


def test_a_quoted_rename_is_split_into_its_two_unquoted_ends() -> None:
    status = 'R  "my dir/AGENTS.md" -> "my dir/OLD.md"\n'

    assert protected_paths.uncommitted(status) == (
        Change(path="my dir/AGENTS.md", kind="deleted"),
        Change(path="my dir/OLD.md", kind="added"),
    )


def test_an_arrow_inside_the_quotes_of_a_rename_end_is_part_of_that_path() -> None:
    status = 'R  "x -> y.md" -> z.md\n'

    assert protected_paths.uncommitted(status) == (
        Change(path="x -> y.md", kind="deleted"),
        Change(path="z.md", kind="added"),
    )


def test_a_quoted_untracked_path_holding_an_arrow_is_one_path() -> None:
    assert protected_paths.uncommitted('?? "a -> b.md"\n') == (
        Change(path="a -> b.md", kind="added"),
    )


def test_untracked_names_a_quoted_path_unquoted() -> None:
    assert protected_paths.untracked('?? "my dir/x.md"\n') == frozenset({"my dir/x.md"})


def test_an_unmerged_quoted_path_is_named_unquoted() -> None:
    assert unmerged_paths('UU "my dir/x.md"\n') == ("my dir/x.md",)


# ── the commit guard: a rename is two paths, a name holding the arrow is one ─
# The porcelain lines below are the ones real git printed for each case.


def a_guarded_commit(line: str, *, workdir: str = "") -> tuple[StepResult, FakeGit]:
    """One `git.commit` row over one porcelain line, checked by the real rule."""
    if workdir:
        git = FakeGit(status=[line])
        row = a_row(
            kind=KIND,
            with_resolved={"message": "story 1-1: thing (orchestrator)", "workdir": workdir},
            path="stories[0].commit-guard",
        )
    else:
        git = FakeGit(status=[""], status_ignoring_submodules=[line])
        row = a_commit_row()
    rule = FrameAnchors(git=FakeGit(), worktree=Path(WORKTREE), workdir=workdir)
    return GitCommitExecutor().execute(a_context(row, git=git, protected_paths=rule)), git


def test_a_file_whose_name_holds_the_arrow_is_not_read_as_a_rename_into_an_anchor() -> None:
    result, git = a_guarded_commit('A  "notes -> AGENTS.md"\n')

    assert result.status == "done"
    assert result.park is None
    assert len(git.called("commit")) == 1


def test_an_agents_file_under_a_folder_whose_name_holds_the_arrow_is_one_hit() -> None:
    result, _ = a_guarded_commit('A  "a -> b/AGENTS.md"\n')

    assert result.payload == {"hits": [{"path": "a -> b/AGENTS.md"}]}


def test_renaming_an_anchor_away_is_a_hit_on_its_old_path() -> None:
    result, git = a_guarded_commit('R  "my dir/AGENTS.md" -> "my dir/OLD.md"\n')

    assert result.payload == {"hits": [{"path": "my dir/AGENTS.md"}]}
    assert git.called("commit") == []


def test_a_rename_into_an_anchor_name_is_a_hit_on_the_new_path_alone() -> None:
    result, git = a_guarded_commit('R  src/a.md -> "new dir/AGENTS.md"\n')

    assert result.park is not None
    assert result.park.kind == "protected_path"
    assert result.payload == {"hits": [{"path": "new dir/AGENTS.md"}]}
    assert git.called("commit") == []


def test_a_rename_inside_a_workdir_carries_the_prefix_on_both_ends() -> None:
    result, git = a_guarded_commit('R  src/a.md -> "new dir/AGENTS.md"\n', workdir="my sub")

    assert result.payload == {"hits": [{"path": "my sub/new dir/AGENTS.md"}]}
    assert git.called("commit") == []


def test_the_commit_guard_hands_the_rule_each_end_of_a_rename_as_its_own_path() -> None:
    assert _changed('R  src/a.md -> "new dir/AGENTS.md"\n') == ("src/a.md", "new dir/AGENTS.md")
