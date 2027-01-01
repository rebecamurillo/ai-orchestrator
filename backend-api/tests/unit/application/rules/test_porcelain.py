"""`rules/porcelain.py`: one porcelain v1 line as its code and unquoted paths (issue #130)."""

from __future__ import annotations

from pathlib import Path

import pytest

from orchestrator.application.rules.porcelain import StagedPath, entry
from orchestrator.application.rules.protected_paths import FrameAnchors
from orchestrator.application.steps.git_commit import _changed
from tests.unit.fakes.git import FakeGit


def test_a_bare_path_is_taken_as_it_is() -> None:
    assert entry(" M src/thing.py") == ("M", ("src/thing.py",))


def test_a_quoted_path_is_unquoted() -> None:
    assert entry('?? "my dir/AGENTS.md"') == ("??", ("my dir/AGENTS.md",))


def test_a_bare_rename_is_two_paths() -> None:
    assert entry("R  old.md -> new.md") == ("R", ("old.md", "new.md"))


def test_a_copy_is_two_paths_too() -> None:
    assert entry("C  a.md -> b.md") == ("C", ("a.md", "b.md"))


def test_a_rename_whose_new_end_alone_is_quoted() -> None:
    assert entry('R  old.md -> "new dir/x.md"') == ("R", ("old.md", "new dir/x.md"))


def test_a_rename_whose_old_end_alone_is_quoted() -> None:
    assert entry('R  "old dir/x.md" -> new.md') == ("R", ("old dir/x.md", "new.md"))


def test_a_rename_line_without_an_arrow_is_one_path() -> None:
    assert entry("R  lonely.md") == ("R", ("lonely.md",))


def test_a_quoted_rename_end_without_an_arrow_after_it_is_one_path() -> None:
    assert entry('R  "only one.md"') == ("R", ("only one.md",))


def test_an_arrow_in_a_bare_path_of_a_non_rename_is_part_of_the_path() -> None:
    assert entry(" M a -> b.md") == ("M", ("a -> b.md",))


@pytest.mark.parametrize(
    ("escape", "char"),
    [
        ('\\"', '"'),
        ("\\\\", "\\"),
        ("\\a", "\a"),
        ("\\b", "\b"),
        ("\\t", "\t"),
        ("\\n", "\n"),
        ("\\v", "\v"),
        ("\\f", "\f"),
        ("\\r", "\r"),
    ],
)
def test_every_c_escape_git_writes_is_decoded(escape: str, char: str) -> None:
    assert entry(f'?? "x{escape}y"') == ("??", (f"x{char}y",))


def test_octal_escapes_are_bytes_of_one_utf8_character() -> None:
    assert entry('?? "sp\\303\\251cs/SPEC.md"') == ("??", ("spécs/SPEC.md",))


def test_an_undecodable_octal_byte_survives_as_a_surrogate() -> None:
    assert entry('?? "\\377.md"') == ("??", ("\udcff.md",))


def test_a_non_ascii_character_already_printed_raw_is_kept() -> None:
    assert entry('?? "é x.md"') == ("??", ("é x.md",))


@pytest.mark.parametrize("text", ["\\9xy", "\\12", "\\q"])
def test_a_backslash_that_starts_no_escape_is_kept_literally(text: str) -> None:
    assert entry(f'?? "{text}"') == ("??", (text,))


def test_an_unterminated_quote_is_returned_as_it_came() -> None:
    assert entry('?? "open') == ("??", ('"open',))


def test_the_commit_guard_sees_a_renamed_anchor_whose_quoted_old_end_holds_the_arrow() -> None:
    changed = _changed('R  "a -> b/AGENTS.md" -> new.md\n')
    rule = FrameAnchors(git=FakeGit(), worktree=Path("/w"), anchors=frozenset())

    assert changed == ("a -> b/AGENTS.md", "new.md")
    staged = tuple(StagedPath(path) for path in changed)
    assert rule.check(changed=staged, accepted=()) == ("a -> b/AGENTS.md",)


def test_a_plain_string_holding_the_arrow_is_still_read_both_ways() -> None:
    """A caller that is not the commit guard may hand `check` a joined `old -> new`."""
    rule = FrameAnchors(git=FakeGit(), worktree=Path("/w"), anchors=frozenset())

    assert rule.check(changed=("AGENTS.md -> new.md",), accepted=()) == ("AGENTS.md",)


def test_a_hit_on_one_staged_path_is_reported_as_a_plain_string() -> None:
    rule = FrameAnchors(git=FakeGit(), worktree=Path("/w"), anchors=frozenset())

    (hit,) = rule.check(changed=(StagedPath("x y/AGENTS.md"),), accepted=())

    assert type(hit) is str
