"""In-memory `GitHub` — the one fake for that port (AD-18). Reuse it; do not write another.

A test sets the world (`issues`, `comments`, `pull_requests`, the checks of each commit) and
reads back `calls`. Per-method scripted failures (`fail`) are consumed one per call, so a test
can make the third poll of a wait unreadable and the fourth answer again. `checks` takes a list
of answers per sha, one per poll; the last one repeats.
"""

from __future__ import annotations

from collections.abc import Iterable
from dataclasses import replace

from orchestrator.domain.ports.github import (
    CheckRun,
    CommitStatus,
    GitHubError,
    Issue,
    IssueComment,
    PullRequest,
)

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
    ) -> None:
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

    def merge_pull(self, owner: str, repo: str, number: int, *, sha: str, method: str) -> str:
        self._enter("merge_pull", owner, repo, number, sha, method)
        for index, (branch, pr) in enumerate(self.pull_requests):
            if pr.number == number:
                self.pull_requests[index] = (branch, replace(pr, state="closed", merged=True))
        return self.merge_sha

    def delete_branch(self, owner: str, repo: str, branch: str) -> None:
        self._enter("delete_branch", owner, repo, branch)
        self.deleted.append(branch)
