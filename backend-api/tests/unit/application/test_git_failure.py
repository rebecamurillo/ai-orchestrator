"""A git failure on the way to a package, reported as the remote's refusal (issue 31)."""

from __future__ import annotations

import pytest

from orchestrator.application import findings
from orchestrator.application.git_failure import AUTH_HINT, UNREACHABLE_HINT, remote_failure
from orchestrator.domain.errors import DomainError, RemoteFailure
from orchestrator.domain.ports.git import GitError

URL = "https://github.com/org/hub.git"


def failing(output: str) -> GitError:
    return GitError(command="git ls-remote", exit_code=128, output=output)


@pytest.mark.parametrize(
    "output",
    [
        "remote: Invalid username or token. Password authentication is not supported.\n"
        "fatal: Authentication failed for 'https://github.com/org/hub.git/'",
        "fatal: unable to access 'https://github.com/org/hub.git/': "
        "The requested URL returned error: 401",
        "fatal: unable to access 'https://github.com/org/hub.git/': "
        "The requested URL returned error: 403",
        "fatal: could not read Username for 'https://github.com': terminal prompts disabled",
        "remote: Repository not found.\nfatal: repository 'https://github.com/org/hub.git/' "
        "not found",
        "git@github.com: Permission denied (publickey).",
    ],
)
def test_a_refused_credential_says_the_token_was_refused(output: str) -> None:
    refusal = remote_failure(failing(output), URL)

    assert refusal.hint == AUTH_HINT
    assert "GITHUB_TOKEN" in AUTH_HINT
    assert ".env" in AUTH_HINT
    assert "restart" in AUTH_HINT


@pytest.mark.parametrize(
    "output",
    [
        "fatal: unable to access 'https://github.com/org/hub.git/': Could not resolve host",
        "git ls-remote timed out after 60 s",
        "error: sha 4012a0 is not an error 4012",
    ],
)
def test_anything_else_says_the_remote_could_not_be_reached(output: str) -> None:
    assert remote_failure(failing(output), URL).hint == UNREACHABLE_HINT


def test_the_failure_names_the_url_and_keeps_gits_redacted_words() -> None:
    refusal = remote_failure(failing("fatal: Authentication failed for ***"), URL)

    assert isinstance(refusal, RemoteFailure)
    assert isinstance(refusal, DomainError)
    assert (refusal.url, refusal.output) == (URL, "fatal: Authentication failed for ***")
    assert URL in str(refusal)
    assert "Authentication failed for ***" in str(refusal)
    assert AUTH_HINT in str(refusal)


def test_the_refusal_code_is_a_check_entry_with_a_guide_page() -> None:
    entry = findings.entry(findings.REFUSAL_GIT_REMOTE_FAILED)

    assert (entry.code, entry.area, entry.source) == (
        "refusal-git-remote-failed",
        "refusal",
        "check",
    )
    assert entry.explanation
    assert findings.guide_id(entry.code) == "errors/refusal-git-remote-failed"
