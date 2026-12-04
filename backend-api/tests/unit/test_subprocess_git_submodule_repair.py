"""`submodule_update` finishes a checkout a stopped update left undone (issue #50).

What the issue found after a killed update: the member was cloned and its HEAD set to the
recorded commit, but the checkout never ran — no index, a folder holding only `.git`. A
plain `git submodule update` sees HEAD already at the recorded commit and skips the member,
so the row reported `done` and the next clean-tree check failed on `modified content`.

The repair is narrow on purpose: only a submodule with **no index at all** is checked out
again. A member with an index — one an agent changed — is left exactly as it is, because
that is work, not a half-made checkout.
"""

from __future__ import annotations

from pathlib import Path

from orchestrator.infrastructure.git.subprocess_git import SubprocessGit
from tests.unit.test_subprocess_git_submodules import (
    MEMBER_FILE,
    WORKDIR,
    base,
    git,
    hub_origin,
    initialized,
    member_origin,
    run_git,
    worktree,
)

__all__ = ["base", "git", "hub_origin", "initialized", "member_origin", "worktree"]


def stop_before_the_checkout(submodule: Path) -> None:
    """The state the issue's follow-up describes: HEAD at the gitlink, no index, no files."""
    index = run_git("rev-parse", "--path-format=absolute", "--git-path", "index", cwd=submodule)
    Path(index.strip()).unlink()
    (submodule / MEMBER_FILE).unlink()


def test_a_member_whose_checkout_never_ran_is_checked_out_by_the_next_update(
    git: SubprocessGit, initialized: Path
) -> None:
    member = initialized / WORKDIR
    stop_before_the_checkout(member)
    assert run_git("status", "--porcelain", cwd=initialized).strip()

    assert git.submodule_update(initialized) == (WORKDIR,)

    assert (member / MEMBER_FILE).read_text() == "member\n"
    assert run_git("status", "--porcelain", cwd=member).strip() == ""
    assert run_git("status", "--porcelain", cwd=initialized).strip() == ""


def test_a_member_carrying_uncommitted_work_is_left_as_it_is(
    git: SubprocessGit, initialized: Path
) -> None:
    member = initialized / WORKDIR
    (member / MEMBER_FILE).write_text("an agent's edit\n")
    (member / "new.txt").write_text("an agent's new file\n")

    git.submodule_update(initialized)

    assert (member / MEMBER_FILE).read_text() == "an agent's edit\n"
    assert (member / "new.txt").read_text() == "an agent's new file\n"
