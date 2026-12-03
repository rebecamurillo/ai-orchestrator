"""The git adapter's network commands: git's own low-speed abort, and what a timeout says.

Issue #50: a stalled HTTPS transfer never failed on its own, so the row waited for the whole
per-command timeout and then reported a bare `timeout after 120 s`. git can abort a
transfer that stays under a byte rate for a number of seconds (`http.lowSpeedLimit` /
`http.lowSpeedTime`), which turns the stall into git's own failure with git's own message.
That is an abort, never a retry (hard rule 7).

The options apply to HTTP(S) only, and this suite reaches `file://` repositories only, so
what is asserted is that every command which moves objects carries them, that a child
`git submodule` starts reads them, and what a timed-out command reports.
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import pytest

from orchestrator.domain.ports.git import GitError
from orchestrator.infrastructure.git import subprocess_git
from orchestrator.infrastructure.git.group_process import GroupTimedOut
from orchestrator.infrastructure.git.subprocess_git import (
    LOW_SPEED,
    LOW_SPEED_LIMIT_BYTES,
    LOW_SPEED_TIME_SECONDS,
    TIMEOUT_SECONDS,
    SubprocessGit,
    network_options,
    timeout_output,
)
from orchestrator.infrastructure.redact import REDACTION

TOKEN = "ghp_0123456789abcdefghijklmnopqrstuvwxyz"
LOW_SPEED_TEXT = (
    f"-c http.lowSpeedLimit={LOW_SPEED_LIMIT_BYTES} -c http.lowSpeedTime={LOW_SPEED_TIME_SECONDS}"
)


def run_git(*arguments: str, cwd: Path) -> str:
    environment = {
        **os.environ,
        "GIT_AUTHOR_NAME": "e2e",
        "GIT_AUTHOR_EMAIL": "e2e@example.invalid",
        "GIT_COMMITTER_NAME": "e2e",
        "GIT_COMMITTER_EMAIL": "e2e@example.invalid",
        "GIT_ALLOW_PROTOCOL": "file",
    }
    return subprocess.run(  # fixed argv, no shell
        ["git", *arguments], cwd=cwd, env=environment, capture_output=True, text=True, check=True
    ).stdout


@pytest.fixture
def git() -> SubprocessGit:
    return SubprocessGit(TOKEN)


def test_the_abort_fires_well_inside_the_per_command_timeout() -> None:
    """A stall must become git's own failure before the adapter's timeout kills it."""
    assert LOW_SPEED_LIMIT_BYTES > 0
    assert 0 < LOW_SPEED_TIME_SECONDS < TIMEOUT_SECONDS


@pytest.mark.parametrize(
    "arguments",
    [
        ("clone", "--no-checkout", "--", "u", "d"),
        ("-C", "/w", "fetch", "origin"),
        ("-C", "/w", "pull", "--ff-only"),
        ("-C", "/w", "push", "origin", "--", "b"),
        ("-C", "/w", "-c", "core.hooksPath=/dev/null", "submodule", "update", "--init"),
    ],
)
def test_every_command_that_moves_objects_carries_the_abort(arguments: tuple[str, ...]) -> None:
    assert network_options(arguments) == LOW_SPEED


@pytest.mark.parametrize(
    "arguments",
    [
        ("ls-remote", "--", "u", "HEAD"),
        ("-C", "/w", "status", "--porcelain"),
        ("-C", "/w", "-c", "user.name=fetch", "commit", "--message", "push"),
        ("-C", "/w"),
        (),
    ],
)
def test_a_command_that_moves_no_objects_is_left_as_it_was(arguments: tuple[str, ...]) -> None:
    """`ls-remote` reads refs only; an option value that spells a verb is not the verb."""
    assert network_options(arguments) == ()


def test_a_failed_fetch_reports_the_command_it_ran_with_the_abort(
    git: SubprocessGit, tmp_path: Path
) -> None:
    with pytest.raises(GitError) as raised:
        git.clone_base(f"file://{tmp_path / 'absent.git'}", tmp_path / "base")

    assert raised.value.command.startswith(f"git -c credential.helper= {LOW_SPEED_TEXT} clone")
    assert raised.value.timeout_seconds is None


def test_a_child_that_git_submodule_starts_reads_the_abort(
    git: SubprocessGit, tmp_path: Path
) -> None:
    """`git -c` reaches the clones `git submodule` starts through `GIT_CONFIG_PARAMETERS`,
    which git keeps when it builds a submodule's environment. Observed with `foreach`, the
    same way the credential's inheritance is."""
    member = tmp_path / "member"
    member.mkdir()
    run_git("init", "--quiet", ".", cwd=member)
    run_git("commit", "--quiet", "--allow-empty", "--message", "member", cwd=member)
    hub = tmp_path / "hub"
    hub.mkdir()
    run_git("init", "--quiet", ".", cwd=hub)
    run_git("submodule", "--quiet", "add", f"file://{member}", "repos/member", cwd=hub)

    seen = git._run(
        "-C", str(hub), "submodule", "foreach", "--quiet", "git config http.lowSpeedTime"
    )

    assert seen.strip() == str(LOW_SPEED_TIME_SECONDS)


def test_a_timed_out_command_says_how_long_and_keeps_what_git_wrote() -> None:
    assert timeout_output(120, "Cloning into 'repos/member'...\n") == (
        "timeout after 120 s\nCloning into 'repos/member'..."
    )


def test_a_timed_out_command_that_wrote_nothing_is_the_timeout_line_alone() -> None:
    assert timeout_output(120, " \n") == "timeout after 120 s"


def test_a_timeout_carries_its_seconds_on_the_error(tmp_path: Path) -> None:
    """The seconds travel on the error so a row can name them in its reason."""
    impatient = SubprocessGit(TOKEN, timeout_seconds=0)

    with pytest.raises(GitError) as raised:
        impatient.ls_remote(f"file://{tmp_path / 'absent.git'}")

    assert raised.value.timeout_seconds == 0
    assert raised.value.output.splitlines()[0] == "timeout after 0 s"


def test_what_a_timed_out_command_wrote_is_redacted_like_any_other_output(
    git: SubprocessGit, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The partial output is stored on the attempt, so a credential in it is `***` (AD-5)."""

    def stalled(*_arguments: object, **_options: object) -> None:
        raise GroupTimedOut(f"fatal: https://x-access-token:{TOKEN}@example.invalid stalled")

    monkeypatch.setattr(subprocess_git, "run_in_group", stalled)

    with pytest.raises(GitError) as raised:
        git._run("-C", "/w", "fetch", "origin")

    assert TOKEN not in raised.value.output
    assert REDACTION in raised.value.output
    assert raised.value.output.startswith(f"timeout after {TIMEOUT_SECONDS} s\n")
    assert raised.value.timeout_seconds == TIMEOUT_SECONDS
