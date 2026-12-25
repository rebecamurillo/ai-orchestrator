"""`infrastructure/git/submodules.py::submodule_update(recursive=False)` (issue #89 A2,
2026-12-23): the update and the listing after it both stop at the first level, and the
default is the `--recursive` command it always was. Observed as the commands the mixin
sends, over a recording runner — no repository is needed to see an argument list."""

from __future__ import annotations

from pathlib import Path

from orchestrator.infrastructure.git.submodules import SubmoduleCommands

TREE = Path("/work/wt/hub")


class Recording(SubmoduleCommands):
    """The two helpers `SubprocessGit` gives the mixin, answering from a script."""

    def __init__(self) -> None:
        self.ran: list[tuple[str, ...]] = []

    def _run(self, *arguments: str) -> str:
        self.ran.append(arguments)
        return ""

    def _attempt(self, *arguments: str) -> str | None:
        self.ran.append(arguments)
        if "status" in arguments:
            return " 1111111111111111111111111111111111111111 repos/alpha (heads/main)\n"
        return None


def submodule_commands(git: Recording) -> list[tuple[str, ...]]:
    return [call for call in git.ran if "submodule" in call]


def test_a_shallow_update_sends_no_recursive_flag_anywhere() -> None:
    git = Recording()

    paths = git.submodule_update(TREE, recursive=False)

    assert paths == ("repos/alpha",)
    update, status = submodule_commands(git)
    assert update[-3:] == ("submodule", "update", "--init")
    assert "status" in status
    assert "--recursive" not in update + status


def test_the_default_update_recurses_as_before() -> None:
    git = Recording()

    git.submodule_update(TREE)

    update, status = submodule_commands(git)
    assert update[-4:] == ("submodule", "update", "--init", "--recursive")
    assert status[-1] == "--recursive"
