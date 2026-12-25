"""`GitHub` over GitHub's REST API, with the backend's `GITHUB_TOKEN` (AD-5).

The token is in the request headers only: never in `GitHubError`, a log event, a repr or an
exchange summary. A non-2xx answer becomes `GitHubError` with GitHub's `message` and the
`message`/`code` of each entry of its `errors[]`; a network failure, an unreadable body or an
answer of an unexpected shape becomes one with no status. A 403 carrying the rate-limit headers
is marked `rate_limited`. The issue's last body edit time is GraphQL's `lastEditedAt` (the REST
API has none); its errors come back as a `GitHubError` without status.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Any
from urllib.parse import quote

import httpx
import structlog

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

log = structlog.get_logger(__name__)

API = "https://api.github.com"
GRAPHQL = "/graphql"
EDITED_QUERY = (
    "query($o: String!, $r: String!, $n: Int!) "
    "{ repository(owner: $o, name: $r) { issue(number: $n) { lastEditedAt } } }"
)
REQUIRED_RULE = "required_status_checks"
LABELED = "labeled"
TIMEOUT_SECONDS = 15.0
PER_PAGE = 100
#: A list read stops after this many pages (10 000 entries).
MAX_PAGES = 100
NO_BODY = "no readable answer"
UNEXPECTED = "an answer of an unexpected shape"


class GitHubRest:
    """The `GitHub` port, one `httpx.Client` per call."""

    def __init__(self, token: str, transport: httpx.BaseTransport | None = None) -> None:
        self._headers = {
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
            "X-GitHub-Api-Version": "2022-11-28",
        }
        self._transport = transport

    def __repr__(self) -> str:
        return "GitHubRest()"

    def _call(self, method: str, path: str, **kwargs: Any) -> Any:
        try:
            with httpx.Client(transport=self._transport, timeout=TIMEOUT_SECONDS) as client:
                response = client.request(method, API + path, headers=self._headers, **kwargs)
        except httpx.HTTPError as error:
            raise _failed(method, path, None, f"{type(error).__name__}: no answer") from None
        if not response.is_success:
            limited = response.status_code == httpx.codes.FORBIDDEN and _rate_limited(response)
            raise _failed(method, path, response.status_code, _message(response), limited)
        if response.status_code == httpx.codes.NO_CONTENT:
            return None
        try:
            return response.json()
        except ValueError:
            raise _failed(method, path, None, NO_BODY) from None

    def _pages(self, path: str, params: dict[str, Any], key: str | None = None) -> list[Any]:
        found: list[Any] = []
        for page in range(1, MAX_PAGES + 1):
            answer = self._call("GET", path, params={**params, "per_page": PER_PAGE, "page": page})
            items = answer[key] if key is not None else answer
            if not isinstance(items, list):
                raise TypeError(path)
            found.extend(items)
            if len(items) < PER_PAGE:
                break
        return found

    def issue(self, owner: str, repo: str, number: int) -> Issue:
        path = f"/repos/{owner}/{repo}/issues/{number}"
        return _shaped("GET", path, lambda: _issue(self._call("GET", path)))

    def issue_comments(self, owner: str, repo: str, number: int) -> tuple[IssueComment, ...]:
        path = f"/repos/{owner}/{repo}/issues/{number}/comments"
        return _shaped("GET", path, lambda: tuple(_comment(i) for i in self._pages(path, {})))

    def pulls(self, owner: str, repo: str, head: str, state: str) -> tuple[PullRequest, ...]:
        path = f"/repos/{owner}/{repo}/pulls"
        params = {"state": state, "head": f"{owner}:{head}"}
        return _shaped("GET", path, lambda: tuple(_pull(i) for i in self._pages(path, params)))

    def create_pull(  # noqa: PLR0913 — the port's signature
        self, owner: str, repo: str, *, head: str, base: str, title: str, body: str
    ) -> PullRequest:
        path = f"/repos/{owner}/{repo}/pulls"
        payload = {"head": head, "base": base, "title": title, "body": body}
        return _shaped("POST", path, lambda: _pull(self._call("POST", path, json=payload)))

    def update_pull(
        self, owner: str, repo: str, number: int, *, title: str, body: str
    ) -> PullRequest:
        path = f"/repos/{owner}/{repo}/pulls/{number}"
        payload = {"title": title, "body": body}
        return _shaped("PATCH", path, lambda: _pull(self._call("PATCH", path, json=payload)))

    def check_runs(self, owner: str, repo: str, sha: str) -> tuple[CheckRun, ...]:
        path = f"/repos/{owner}/{repo}/commits/{sha}/check-runs"
        return _shaped(
            "GET",
            path,
            lambda: tuple(
                _run(i) for i in self._pages(path, {"filter": "latest"}, key="check_runs")
            ),
        )

    def statuses(self, owner: str, repo: str, sha: str) -> tuple[CommitStatus, ...]:
        path = f"/repos/{owner}/{repo}/commits/{sha}/status"
        return _shaped(
            "GET", path, lambda: tuple(_status(i) for i in self._pages(path, {}, key="statuses"))
        )

    def merge_pull(self, owner: str, repo: str, number: int, *, sha: str, method: str) -> str:
        path = f"/repos/{owner}/{repo}/pulls/{number}/merge"
        payload = {"sha": sha, "merge_method": method}
        return _shaped("PUT", path, lambda: str(self._call("PUT", path, json=payload)["sha"]))

    def delete_branch(self, owner: str, repo: str, branch: str) -> None:
        self._call("DELETE", f"/repos/{owner}/{repo}/git/refs/heads/{quote(branch, safe='/')}")

    def check_suites(self, owner: str, repo: str, sha: str) -> tuple[CheckSuite, ...]:
        path = f"/repos/{owner}/{repo}/commits/{sha}/check-suites"
        return _shaped(
            "GET", path, lambda: tuple(_suite(i) for i in self._pages(path, {}, key="check_suites"))
        )

    def required_checks(self, owner: str, repo: str, branch: str) -> tuple[str, ...]:
        path = f"/repos/{owner}/{repo}/rules/branches/{quote(branch, safe='/')}"
        return _shaped("GET", path, lambda: _required(self._pages(path, {})))

    def label_applied(self, owner: str, repo: str, number: int, label: str) -> LabelEvent | None:
        path = f"/repos/{owner}/{repo}/issues/{number}/timeline"
        return _shaped("GET", path, lambda: _labelled(self._pages(path, {}), label))

    def body_edited_at(self, owner: str, repo: str, number: int) -> str | None:
        payload = {"query": EDITED_QUERY, "variables": {"o": owner, "r": repo, "n": number}}
        return _shaped("POST", GRAPHQL, lambda: _edited(self._call("POST", GRAPHQL, json=payload)))


def _shaped[T](method: str, path: str, build: Callable[[], T]) -> T:
    """`build()`, with an answer of an unexpected shape reported like any failed call."""
    try:
        return build()
    except KeyError, TypeError, ValueError, AttributeError:
        raise _failed(method, path, None, UNEXPECTED) from None


def _text(data: dict[str, Any], key: str) -> str:
    return str(data.get(key) or "")


def _login(data: dict[str, Any]) -> str:
    user = data.get("user")
    return _text(user, "login") if isinstance(user, dict) else ""


def _issue(data: dict[str, Any]) -> Issue:
    return Issue(
        number=int(data["number"]),
        title=_text(data, "title"),
        state=_text(data, "state"),
        labels=tuple(str(label["name"]) for label in data.get("labels") or []),
        author=_login(data),
        url=_text(data, "html_url"),
        created_at=_text(data, "created_at"),
        updated_at=_text(data, "updated_at"),
        body=_text(data, "body"),
        pull_request="pull_request" in data,
        association=_text(data, "author_association") or "NONE",
    )


def _comment(data: dict[str, Any]) -> IssueComment:
    return IssueComment(
        author=_login(data),
        association=_text(data, "author_association") or "NONE",
        created_at=_text(data, "created_at"),
        body=_text(data, "body"),
    )


def _pull(data: dict[str, Any]) -> PullRequest:
    return PullRequest(
        number=int(data["number"]),
        url=_text(data, "html_url"),
        state=_text(data, "state"),
        merged=bool(data.get("merged_at") or data.get("merged")),
        head_sha=_text(data["head"], "sha"),
        base=_text(data["base"], "ref"),
    )


def _run(data: dict[str, Any]) -> CheckRun:
    conclusion = data.get("conclusion")
    return CheckRun(
        name=_text(data, "name"),
        status=_text(data, "status"),
        conclusion=str(conclusion) if conclusion is not None else None,
        url=_text(data, "html_url") or _text(data, "details_url"),
    )


def _status(data: dict[str, Any]) -> CommitStatus:
    return CommitStatus(
        context=_text(data, "context"), state=_text(data, "state"), url=_text(data, "target_url")
    )


def _message(response: httpx.Response) -> str:
    """GitHub's `message`, then each `errors[]` entry's `message` or `code`."""
    try:
        data = response.json()
    except ValueError:
        data = None
    if not isinstance(data, dict):
        return response.reason_phrase or NO_BODY
    parts = [str(data.get("message") or response.reason_phrase or NO_BODY)]
    for entry in data.get("errors") or []:
        detail = (entry.get("message") or entry.get("code")) if isinstance(entry, dict) else entry
        if detail:
            parts.append(str(detail))
    return "; ".join(parts)


def _suite(data: dict[str, Any]) -> CheckSuite:
    app = data.get("app")
    return CheckSuite(
        app=_text(app, "slug") if isinstance(app, dict) else "",
        status=_text(data, "status"),
        runs=int(data.get("latest_check_runs_count") or 0),
    )


def _required(rules: list[Any]) -> tuple[str, ...]:
    """The contexts of every `required_status_checks` rule, in order, once each."""
    contexts: list[str] = []
    for rule in rules:
        if rule["type"] != REQUIRED_RULE:
            continue
        for check in rule["parameters"]["required_status_checks"]:
            contexts.append(str(check["context"]))
    return tuple(dict.fromkeys(contexts))


def _labelled(events: list[Any], label: str) -> LabelEvent | None:
    """The last `labeled` event for `label` (time and actor), or `None`."""
    found = [
        LabelEvent(at=str(event["created_at"]), actor=_text(event.get("actor") or {}, "login"))
        for event in events
        if event.get("event") == LABELED and (event.get("label") or {}).get("name") == label
    ]
    return found[-1] if found else None


def _edited(answer: dict[str, Any]) -> str | None:
    """`lastEditedAt` of the issue, or the GraphQL errors as a `GitHubError`."""
    if answer.get("errors"):
        message = "; ".join(str(e.get("message")) for e in answer["errors"])
        raise _failed("POST", GRAPHQL, None, message)
    edited = answer["data"]["repository"]["issue"]["lastEditedAt"]
    return str(edited) if edited else None


def _rate_limited(response: httpx.Response) -> bool:
    headers = response.headers
    return "retry-after" in headers or headers.get("x-ratelimit-remaining") == "0"


def _failed(
    method: str, path: str, status: int | None, message: str, limited: bool = False
) -> GitHubError:
    answer = status if status is not None else "no answer"
    log.warning("github_call_failed", method=method, path=path, status=status)
    return GitHubError(
        status=status,
        message=message,
        exchange=f"{method} {path} → {answer}: {message}",
        rate_limited=limited,
    )
