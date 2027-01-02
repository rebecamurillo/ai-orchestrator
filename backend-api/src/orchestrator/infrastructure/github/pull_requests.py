"""`PullRequests` over the GitHub REST API."""

from __future__ import annotations

from urllib.parse import quote

import httpx
import structlog

log = structlog.get_logger(__name__)

API_URL = "https://api.github.com/repos/{owner}/{repo}/pulls"
COMPARE_URL = "https://api.github.com/repos/{owner}/{repo}/compare/{base}...{head}"
TIMEOUT_SECONDS = 10.0
#: Compare `status` values: the head has nothing the base lacks, or has something it lacks.
CONTAINED_STATUSES = frozenset({"identical", "behind"})
NOT_CONTAINED_STATUSES = frozenset({"ahead", "diverged"})


class GitHubPullRequests:
    def __init__(self, token: str, transport: httpx.BaseTransport | None = None) -> None:
        self._headers = {
            "Authorization": f"Bearer {token}",
            "Accept": "application/vnd.github+json",
        }
        self._transport = transport

    def merged(self, owner: str, repo: str, head: str) -> bool | None:
        status: int | None = None
        try:
            with httpx.Client(transport=self._transport, timeout=TIMEOUT_SECONDS) as client:
                response = client.get(
                    API_URL.format(owner=owner, repo=repo),
                    params={"state": "closed", "head": f"{owner}:{head}", "per_page": 100},
                    headers=self._headers,
                )
            status = response.status_code
            if status == httpx.codes.OK:
                items = response.json()
                if isinstance(items, list) and all(isinstance(i, dict) for i in items):
                    return any(item.get("merged_at") is not None for item in items)
        except httpx.HTTPError, ValueError:
            pass
        log.warning(
            "pull_request_check_unreadable", owner=owner, repo=repo, head=head, status=status
        )
        return None

    def contained(self, owner: str, repo: str, base: str, head: str) -> bool | None:
        status: int | None = None
        try:
            with httpx.Client(transport=self._transport, timeout=TIMEOUT_SECONDS) as client:
                response = client.get(
                    COMPARE_URL.format(
                        owner=owner,
                        repo=repo,
                        base=quote(base, safe="/"),
                        head=quote(head, safe="/"),
                    ),
                    params={"per_page": 1},
                    headers=self._headers,
                )
            status = response.status_code
            if status == httpx.codes.OK:
                body = response.json()
                relation = body.get("status") if isinstance(body, dict) else None
                if relation in CONTAINED_STATUSES:
                    return True
                if relation in NOT_CONTAINED_STATUSES:
                    return False
        except httpx.HTTPError, ValueError:
            pass
        log.warning(
            "branch_compare_unreadable",
            owner=owner,
            repo=repo,
            base=base,
            head=head,
            status=status,
        )
        return None
