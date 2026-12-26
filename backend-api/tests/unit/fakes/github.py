"""In-memory `GitHub` — the one fake for that port (AD-18). Reuse it; do not write another.

A test sets the world (`issues`, `comments`, `pull_requests`, the checks of each commit) and
reads back `calls`. Per-method scripted failures (`fail`) are consumed one per call, so a test
can make the third poll of a wait unreadable and the fourth answer again. `checks` takes a list
of answers per sha, one per poll; the last one repeats. `suites`, `required`, `labelled_at` and
`edited_at` answer the other reads; everything left unset answers "none".
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import replace

from orchestrator.domain.ports.github import (
    CheckRun,
    CheckSuite,
    CommitStatus,
    GitHubError,
    Issue,
    IssueComment,
    LabelEvent,
    PullRequest,
)

#: Who applied a label when a test names nobody.
MAINTAINER = "maintainer"

#: The sha a merge done by this fake reports.
MERGE_SHA = "f00dfeed00000000000000000000000000000000"

#: What one poll of a commit's checks answers: its check runs and its statuses.
Checks = tuple[tuple[CheckRun, ...], tuple[CommitStatus, ...]]


def not_found(path: str) -> GitHubError:
    return GitHubError(status=404, message="Not Found", exchange=f"GET {path} → 404 Not Found")


class FakeGitHub:
    """A scripted GitHub for one or more repositories."""

    def __init__(  # noqa: PLR0913 — one keyword per part of the world a test sets up
        self,
        *,
        issues: Iterable[Issue] = (),
        comments: dict[int, tuple[IssueComment, ...]] | None = None,
        pull_requests: Iterable[tuple[str, PullRequest]] = (),
        checks: dict[str, list[Checks]] | None = None,
        fail: dict[str, list[GitHubError | None]] | None = None,
        merge_sha: str = MERGE_SHA,
        suites: dict[str, list[tuple[CheckSuite, ...]]] | None = None,
        required: dict[str, tuple[str, ...]] | None = None,
        labelled_at: dict[tuple[int, str], str] | None = None,
        edited_at: dict[int, str] | None = None,
        labelled_by: dict[tuple[int, str], str] | None = None,
    ) -> None:
        #: Who applied each `(issue, label)`; absent means `MAINTAINER`.
        self.labelled_by = dict(labelled_by or {})
        #: One answer per `check_suites` call for a sha; the last one repeats.
        self.suites = {sha: list(answers) for sha, answers in (suites or {}).items()}
        #: The required status checks of each base branch's rules.
        self.required = dict(required or {})
        #: When each `(issue, label)` was last applied; absent means never.
        self.labelled_at = dict(labelled_at or {})
        #: When each issue's text was last edited; absent means never.
        self.edited_at = dict(edited_at or {})
        self.issues = {issue.number: issue for issue in issues}
        self.comments = dict(comments or {})
        #: `(head branch, pull request)` pairs; created pulls are appended.
        self.pull_requests: list[tuple[str, PullRequest]] = list(pull_requests)
        self.checks = {sha: list(answers) for sha, answers in (checks or {}).items()}
        self.fail = {name: list(errors) for name, errors in (fail or {}).items()}
        self.merge_sha = merge_sha
        self.calls: list[tuple[str, tuple[object, ...]]] = []
        self.bodies: dict[int, tuple[str, str]] = {}
        self.deleted: list[str] = []

    def called(self, name: str) -> list[tuple[object, ...]]:
        return [args for called, args in self.calls if called == name]

    def _enter(self, name: str, *args: object) -> None:
        self.calls.append((name, args))
        scripted = self.fail.get(name)
        if scripted:
            error = scripted.pop(0)
            if error is not None:
                raise error

    def issue(self, owner: str, repo: str, number: int) -> Issue:
        self._enter("issue", owner, repo, number)
        if number not in self.issues:
            raise not_found(f"/repos/{owner}/{repo}/issues/{number}")
        return self.issues[number]

    def issue_comments(self, owner: str, repo: str, number: int) -> tuple[IssueComment, ...]:
        self._enter("issue_comments", owner, repo, number)
        return self.comments.get(number, ())

    def pulls(self, owner: str, repo: str, head: str, state: str) -> tuple[PullRequest, ...]:
        self._enter("pulls", owner, repo, head, state)
        return tuple(
            pr for branch, pr in self.pull_requests if branch == head and pr.state == state
        )

    def create_pull(  # noqa: PLR0913 — the port's signature
        self, owner: str, repo: str, *, head: str, base: str, title: str, body: str
    ) -> PullRequest:
        self._enter("create_pull", owner, repo, head, base, title, body)
        number = 100 + len(self.pull_requests)
        created = PullRequest(
            number=number,
            url=f"https://github.com/{owner}/{repo}/pull/{number}",
            state="open",
            merged=False,
            head_sha="a" * 40,
            base=base,
        )
        self.pull_requests.append((head, created))
        self.bodies[number] = (title, body)
        return created

    def update_pull(
        self, owner: str, repo: str, number: int, *, title: str, body: str
    ) -> PullRequest:
        self._enter("update_pull", owner, repo, number, title, body)
        self.bodies[number] = (title, body)
        return next(pr for _branch, pr in self.pull_requests if pr.number == number)

    def _poll(self, sha: str, *, consume: bool) -> Checks:
        """The current poll's answer; `statuses`, asked second, moves on to the next one."""
        answers = self.checks.get(sha, [])
        if not answers:
            return (), ()
        if consume and len(answers) > 1:
            return answers.pop(0)
        return answers[0]

    def check_runs(self, owner: str, repo: str, sha: str) -> tuple[CheckRun, ...]:
        self._enter("check_runs", owner, repo, sha)
        return self._poll(sha, consume=False)[0]

    def statuses(self, owner: str, repo: str, sha: str) -> tuple[CommitStatus, ...]:
        self._enter("statuses", owner, repo, sha)
        return self._poll(sha, consume=True)[1]

    def check_suites(self, owner: str, repo: str, sha: str) -> tuple[CheckSuite, ...]:
        self._enter("check_suites", owner, repo, sha)
        answers = self.suites.get(sha, [])
        if not answers:
            return ()
        return answers.pop(0) if len(answers) > 1 else answers[0]

    def required_checks(self, owner: str, repo: str, branch: str) -> tuple[str, ...]:
        self._enter("required_checks", owner, repo, branch)
        return self.required.get(branch, ())

    def label_applied(self, owner: str, repo: str, number: int, label: str) -> LabelEvent | None:
        self._enter("label_applied", owner, repo, number, label)
        at = self.labelled_at.get((number, label))
        if at is None:
            return None
        return LabelEvent(at=at, actor=self.labelled_by.get((number, label), MAINTAINER))

    def body_edited_at(self, owner: str, repo: str, number: int) -> str | None:
        self._enter("body_edited_at", owner, repo, number)
        return self.edited_at.get(number)

    def merge_pull(self, owner: str, repo: str, number: int, *, sha: str, method: str) -> str:
        self._enter("merge_pull", owner, repo, number, sha, method)
        for index, (branch, pr) in enumerate(self.pull_requests):
            if pr.number == number:
                self.pull_requests[index] = (branch, replace(pr, state="closed", merged=True))
        return self.merge_sha

    def delete_branch(self, owner: str, repo: str, branch: str) -> None:
        self._enter("delete_branch", owner, repo, branch)
        self.deleted.append(branch)
