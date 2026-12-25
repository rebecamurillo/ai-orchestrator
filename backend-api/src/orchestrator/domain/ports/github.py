"""The `GitHub` port: the issue, pull-request and checks calls the `issue.read`, `pr.open` and
`pr.merge` kinds make on GitHub's REST API with the backend's `GITHUB_TOKEN` (AD-5).

Agents and `run:` rows hold no GitHub credential, so whatever a Run asks GitHub goes through
this port and an engine step kind. The adapter returns GitHub's facts as they are; deciding
what a conclusion or a state means for the Run is the executors' business.

Every method raises `GitHubError` and nothing else for a call that did not succeed.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Protocol, runtime_checkable

#: The HTTP statuses that mean GitHub could not answer now, rather than refused the request.
TOO_MANY_REQUESTS = 429
SERVER_ERROR = 500


class GitHubError(Exception):
    """A GitHub call that did not succeed.

    `status` is the HTTP status, or `None` when no response came back (network, timeout, an
    unreadable body). `message` is GitHub's own `message` (with its `errors[]` details), or a
    description of what went wrong when GitHub said nothing. `exchange` summarises the request
    and the answer for a step log: method, path, status, message. None of the three ever holds
    the token. `rate_limited` is set by the adapter on a 403 that carries GitHub's rate-limit
    signs (`retry-after`, or `x-ratelimit-remaining: 0`): GitHub answers a spent limit that way.
    """

    def __init__(
        self, *, status: int | None, message: str, exchange: str, rate_limited: bool = False
    ) -> None:
        super().__init__(exchange)
        self.status = status
        self.message = message
        self.exchange = exchange
        self.rate_limited = rate_limited

    @property
    def unreadable(self) -> bool:
        """No answer, a server error or a rate limit: worth asking again later."""
        return (
            self.rate_limited
            or self.status is None
            or self.status >= SERVER_ERROR
            or self.status == TOO_MANY_REQUESTS
        )


@dataclass(frozen=True)
class Issue:
    """One issue as GitHub returns it; `pull_request` is true when the number is a PR."""

    number: int
    title: str
    state: str
    labels: tuple[str, ...]
    author: str
    url: str
    created_at: str
    updated_at: str
    body: str
    pull_request: bool = False
    #: GitHub's `author_association` of the issue's author (`OWNER`, `NONE`, …).
    association: str = ""


@dataclass(frozen=True)
class IssueComment:
    """One comment; `association` is GitHub's `author_association` (`OWNER`, `NONE`, …)."""

    author: str
    association: str
    created_at: str
    body: str


@dataclass(frozen=True)
class PullRequest:
    """One pull request; `merged` is true once GitHub recorded a merge."""

    number: int
    url: str
    state: str
    merged: bool
    head_sha: str
    base: str


@dataclass(frozen=True)
class CheckRun:
    """One check run on a commit: `status` `queued | in_progress | completed`, and the
    `conclusion` GitHub gives a completed one."""

    name: str
    status: str
    conclusion: str | None
    url: str


@dataclass(frozen=True)
class CommitStatus:
    """The latest commit status of one context: `state` `pending | success | failure | error`."""

    context: str
    state: str
    url: str


@dataclass(frozen=True)
class CheckSuite:
    """One check suite on a commit: the app that owns it (its slug, `github-actions` for
    Actions), its `status` (`queued | in_progress | completed`) and how many check runs it
    has created so far."""

    app: str
    status: str
    runs: int


@dataclass(frozen=True)
class LabelEvent:
    """The last time a label was applied to an issue (ISO 8601), and the login that did it."""

    at: str
    actor: str


@runtime_checkable
class GitHub(Protocol):
    """GitHub's REST API, as far as the issue and pull-request kinds need it."""

    def issue(self, owner: str, repo: str, number: int) -> Issue:
        """The issue (or pull request) with this number."""
        ...

    def issue_comments(self, owner: str, repo: str, number: int) -> tuple[IssueComment, ...]:
        """Every comment of the issue, oldest first."""
        ...

    def pulls(self, owner: str, repo: str, head: str, state: str) -> tuple[PullRequest, ...]:
        """The pull requests from branch `head` of `owner/repo`, in `state` `open | closed`."""
        ...

    def create_pull(  # noqa: PLR0913 — GitHub's own request: repository, two branches, text
        self, owner: str, repo: str, *, head: str, base: str, title: str, body: str
    ) -> PullRequest:
        """Open a pull request `head → base`."""
        ...

    def update_pull(
        self, owner: str, repo: str, number: int, *, title: str, body: str
    ) -> PullRequest:
        """Replace the title and body of an existing pull request."""
        ...

    def check_runs(self, owner: str, repo: str, sha: str) -> tuple[CheckRun, ...]:
        """The latest check run of every check on commit `sha`."""
        ...

    def statuses(self, owner: str, repo: str, sha: str) -> tuple[CommitStatus, ...]:
        """The latest commit status of every context on commit `sha`."""
        ...

    def check_suites(self, owner: str, repo: str, sha: str) -> tuple[CheckSuite, ...]:
        """Every check suite on commit `sha`."""
        ...

    def required_checks(self, owner: str, repo: str, branch: str) -> tuple[str, ...]:
        """The status-check contexts the rules active on `branch` require."""
        ...

    def label_applied(self, owner: str, repo: str, number: int, label: str) -> LabelEvent | None:
        """When and by whom `label` was last applied to the issue, `None` if it never was."""
        ...

    def body_edited_at(self, owner: str, repo: str, number: int) -> str | None:
        """When the issue's text was last edited (ISO 8601), `None` if it never was."""
        ...

    def merge_pull(self, owner: str, repo: str, number: int, *, sha: str, method: str) -> str:
        """Merge the pull request with `method` only if its head is still `sha`; the merge
        commit's sha."""
        ...

    def delete_branch(self, owner: str, repo: str, branch: str) -> None:
        """Delete `refs/heads/{branch}` on GitHub."""
        ...
