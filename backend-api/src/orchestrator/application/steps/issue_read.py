"""The `issue.read` kind: one GitHub issue, written into the worktree as one markdown file.

Agents hold no GitHub credential (AD-5), so a Run that works from an issue has this engine
row read it. The file is YAML frontmatter (number, title, state, labels, author, url, the two
GitHub dates and `fetched_at`), the body, then `## Comments`.

**The issue is untrusted input**: anyone can open or comment on an issue of a public
repository. The body is written, because a maintainer vouches for it by labelling the issue
(`require_label`); a comment is written only when its author is the repository's owner, a
member or a collaborator, and the file says how many others were left out. The file is
bounded at `MAX_BYTES`, and says so when it was cut.

A closed issue, a pull request's number, a missing label or a missing issue parks
`misconfigured`: each is a Run started on the wrong number, which `retry` re-reads once the
issue is fixed on GitHub. A retry overwrites the file.
"""

from __future__ import annotations

import json
from collections.abc import Sequence

from orchestrator.application.steps import github_step
from orchestrator.application.steps.context import StepContext, require_workspace, resolved_text
from orchestrator.application.steps.github_step import Target
from orchestrator.application.steps.registry import register
from orchestrator.application.steps.step_log import INDENT
from orchestrator.domain.ports.github import GitHubError, Issue, IssueComment
from orchestrator.domain.ports.workspace import WorkspaceError
from orchestrator.domain.values import StepResult

KIND = "issue.read"

NUMBER_KEY = "number"
PATH_KEY = "path"
REQUIRE_LABEL_KEY = "require_label"

#: The authors whose comments are written: GitHub's `author_association` values that mean
#: the repository's own people.
TRUSTED = frozenset({"OWNER", "MEMBER", "COLLABORATOR"})

#: The written file's ceiling, in UTF-8 bytes.
MAX_BYTES = 200_000

NOT_A_NUMBER = "issue.read: number {value!r} is not an issue number"
NO_PATH = "issue.read needs a path inside the worktree"
OUTSIDE = "issue.read: path {path} is outside the worktree"
MISSING = "issue #{n} does not exist in {slug}"
IS_PULL = "#{n} in {slug} is a pull request, not an issue"
CLOSED = "issue #{n} is closed"
NO_LABEL = "issue #{n} does not carry the label {label}"
READING = "reading issue #{n}"
WROTE = "issue #{n} written to {path}"
LEFT_OUT = (
    "{k} comment(s) by people who are not the repository's owner, members or collaborators "
    "were left out."
)
CUT = (
    "\n\n> This file was cut at {limit} bytes by the orchestrator; the issue continues on GitHub.\n"
)
NO_BODY = "(no description)"
NO_COMMENTS = "(no comments)"


class IssueReadExecutor:
    """Read the issue and its trusted comments into `path`, or say why not."""

    def execute(self, ctx: StepContext) -> StepResult:
        found = github_step.target(ctx, KIND)
        if isinstance(found, str):
            return github_step.park(ctx, "misconfigured", found, [])
        raw = ctx.with_resolved.get(NUMBER_KEY)
        number = github_step.whole_number(raw)
        if number is None:
            reason = NOT_A_NUMBER.format(value=resolved_text(ctx.with_resolved, NUMBER_KEY))
            return github_step.park(ctx, "misconfigured", reason, [])
        path = resolved_text(ctx.with_resolved, PATH_KEY)
        if not path:
            return github_step.park(ctx, "misconfigured", NO_PATH, [])
        return _read(ctx, found, number, path)


def _read(ctx: StepContext, target: Target, number: int, path: str) -> StepResult:
    lines = [f"> GET issue {target.slug}#{number}"]
    try:
        issue = target.github.issue(target.owner, target.repo, number)
    except GitHubError as error:
        lines.extend(github_step.exchange_lines(error))
        reason = (
            MISSING.format(n=number, slug=target.slug)
            if error.status == 404  # noqa: PLR2004 — GitHub's "no such issue"
            else github_step.said(READING.format(n=number), error)
        )
        return github_step.park(ctx, "misconfigured", reason, lines)
    lines.append(f"{INDENT}{issue.state} · labels: {', '.join(issue.labels) or 'none'}")
    refusal = _refusal(ctx, issue, target)
    if refusal is not None:
        return github_step.park(ctx, "misconfigured", refusal, lines)
    lines.append(f"> GET comments {target.slug}#{number}")
    try:
        comments = target.github.issue_comments(target.owner, target.repo, number)
    except GitHubError as error:
        lines.extend(github_step.exchange_lines(error))
        return github_step.park(
            ctx, "misconfigured", github_step.said(READING.format(n=number), error), lines
        )
    trusted = [c for c in comments if c.association in TRUSTED]
    lines.append(f"{INDENT}{len(comments)} comment(s), {len(trusted)} written")
    text = render(issue, trusted, len(comments) - len(trusted), _now(ctx))
    try:
        require_workspace(ctx, ctx.cwd).write(path, text)
    except WorkspaceError:
        return github_step.park(ctx, "misconfigured", OUTSIDE.format(path=path), lines)
    lines.append(f"> wrote {path} ({len(text.encode())} bytes)")
    return github_step.done(ctx, WROTE.format(n=number, path=path), lines, output_ref=path)


def _refusal(ctx: StepContext, issue: Issue, target: Target) -> str | None:
    if issue.pull_request:
        return IS_PULL.format(n=issue.number, slug=target.slug)
    if issue.state != "open":
        return CLOSED.format(n=issue.number)
    label = resolved_text(ctx.with_resolved, REQUIRE_LABEL_KEY)
    if label and label not in issue.labels:
        return NO_LABEL.format(n=issue.number, label=label)
    return None


def _now(ctx: StepContext) -> str:
    return ctx.ports.clock.now().isoformat().replace("+00:00", "Z")


def render(issue: Issue, comments: Sequence[IssueComment], left_out: int, fetched_at: str) -> str:
    """The file: frontmatter, body, comments; cut at `MAX_BYTES` with a note when longer."""
    front = {
        "number": issue.number,
        "title": issue.title,
        "state": issue.state,
        "labels": list(issue.labels),
        "author": issue.author,
        "url": issue.url,
        "created_at": issue.created_at,
        "updated_at": issue.updated_at,
        "fetched_at": fetched_at,
    }
    # A JSON scalar or array is valid YAML, quoted wherever it needs to be.
    header = "\n".join(
        f"{key}: {json.dumps(value, ensure_ascii=False)}" for key, value in front.items()
    )
    parts = [f"---\n{header}\n---\n", issue.body.strip() or NO_BODY, "## Comments"]
    if left_out:
        parts.append(LEFT_OUT.format(k=left_out))
    parts.extend(
        f"### {c.author} · {c.association.lower()} · {c.created_at}\n\n{c.body.strip()}"
        for c in comments
    )
    if not comments:
        parts.append(NO_COMMENTS)
    return bounded("\n\n".join(parts) + "\n")


def bounded(text: str) -> str:
    """`text` when it fits `MAX_BYTES`, else its head and a note saying it was cut."""
    encoded = text.encode()
    if len(encoded) <= MAX_BYTES:
        return text
    note = CUT.format(limit=MAX_BYTES)
    head = encoded[: MAX_BYTES - len(note.encode())].decode(errors="ignore")
    return head + note


register(KIND, IssueReadExecutor())
