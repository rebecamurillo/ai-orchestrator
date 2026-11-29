"""A `GitError` met while serving a request, as the refusal an operator can act on (issue 31).

Pure: the adapter has already redacted `GitError.output` (AD-5), so it is carried verbatim.
"""

from __future__ import annotations

import re
from collections.abc import Iterator
from contextlib import contextmanager

from orchestrator.domain.errors import RemoteFailure
from orchestrator.domain.ports.git import GitError

AUTH_HINT = "the instance GITHUB_TOKEN was refused by the remote: rotate it in .env and restart"
UNREACHABLE_HINT = (
    "the remote could not be reached or answered an error: check the repository URL and the "
    "network from the backend, then retry"
)

#: What git and GitHub say when a credential is missing, expired or not allowed; GitHub answers
#: "Repository not found" to a refused token on a private repository.
_REFUSED = re.compile(
    r"\b(?:401|403)\b|authentication failed|invalid username or token|could not read username"
    r"|terminal prompts disabled|permission denied|repository not found",
    re.IGNORECASE,
)


def remote_failure(error: GitError, url: str) -> RemoteFailure:
    """`error`, said as the remote's refusal of `url`, with the hint its words call for."""
    hint = AUTH_HINT if _REFUSED.search(error.output) else UNREACHABLE_HINT
    return RemoteFailure(url=url, output=error.output, hint=hint)


@contextmanager
def remote_failures(url: str) -> Iterator[None]:
    """Every git call inside reports a failure as the remote's refusal of `url`."""
    try:
        yield
    except GitError as error:
        raise remote_failure(error, url) from error
