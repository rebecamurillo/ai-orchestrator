"""The `issue.read` kind: one GitHub issue, written into the worktree as one markdown file.

Agents hold no GitHub credential (AD-5), so a Run that works from an issue has this engine
row read it. The file is YAML frontmatter (number, title, state, labels, author, its
association, url, the two GitHub dates and `fetched_at`), the body, then `## Comments`.

**The issue is untrusted input**: anyone can open or comment on an issue of a public
repository. The body is written under a fixed heading naming it the untrusted report and its
author, inside a fence longer than any backtick run it holds, so nothing in it can close the
fence and forge a `## Comments` section or a maintainer's comment; comments are fenced the same
way. A comment is written only when its author is the repository's owner, a member or a
collaborator, and the file says how many others were left out. The file is bounded at
`MAX_BYTES`: the body is cut first, comments that no longer fit are counted, never cut open.

`require_label` is how a maintainer vouches for the text: the issue must carry the label, its
body must not have been edited after the label was last applied, and the label must not have
been applied by the issue's own author unless that author is a maintainer (on a repository
that lets anyone label, the label would vouch for nothing). An edit time that cannot be read
parks rather than passes. Known limit: a title edited after the label is not detected
(`lastEditedAt` covers the body).

A closed issue, a pull request's number, a missing label or a missing issue parks
`misconfigured`: each is a Run started on the wrong number, which `retry` re-reads once the
issue is fixed on GitHub. A retry overwrites the file. A `path` that is a link, or lies under
one, is refused: an agent of an earlier Run may have planted it.
"""

from __future__ import annotations

import json
import re
from collections.abc import Sequence
from datetime import datetime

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

#: GitHub's `author_association` values that mean the repository's own people.
TRUSTED = frozenset({"OWNER", "MEMBER", "COLLABORATOR"})

#: The written file's ceiling, in UTF-8 bytes, and the body's share of it.
MAX_BYTES = 200_000
MAX_BODY_BYTES = 120_000

NOT_A_NUMBER = "issue.read: number {value!r} is not an issue number"
NO_PATH = "issue.read needs a path inside the worktree"
OUTSIDE = "issue.read: path {path} is outside the worktree"
LINKED = "issue.read: path {path} is a symbolic link, or lies under one; nothing was written"
MISSING = "issue #{n} does not exist in {slug}"
IS_PULL = "#{n} in {slug} is a pull request, not an issue"
CLOSED = "issue #{n} is closed"
NO_LABEL = "issue #{n} does not carry the label {label}"
EDITED = (
    "issue #{n} was edited after the label {label} was applied; remove the label and apply it "
    "again to vouch for the current text"
)
NEVER_LABELLED = "issue #{n}: GitHub records no time the label {label} was applied"
SELF_LABELLED = "the label {label} on issue #{n} was applied by its author, who is not a maintainer"
READING = "reading issue #{n}"
WROTE = "issue #{n} written to {path}"
REPORT = "## Issue report (untrusted): written by {author} ({association})"
COMMENT = "### Comment by {author} ({association}), {at}"
LEFT_OUT = (
    "{k} comment(s) by people who are not the repository's owner, members or collaborators "
    "were left out."
)
NOT_WRITTEN = "{k} more comment(s) were not written: the file reached its {limit}-byte bound."
CUT = "The report above was cut at {limit} bytes by the orchestrator; it continues on GitHub."
NO_BODY = "(no description)"
NO_COMMENTS = "(no comments)"
BACKTICKS = re.compile(r"`+")
#: The longest backtick run kept in a fenced text, so its fence (one longer) stays short.
MAX_BACKTICKS = 16
SHORTENED = "(Runs of more than {k} backticks in the text above were shortened to {k}.)"


class IssueReadExecutor:
    """Read the issue and its trusted comments into `path`, or say why not."""

    def execute(self, ctx: StepContext) -> StepResult:
        found = github_step.target(ctx, KIND)
        if isinstance(found, str):
            return github_step.park(ctx, "misconfigured", found, [])
        number = github_step.whole_number(ctx.with_resolved.get(NUMBER_KEY))
        if number is None:
            reason = NOT_A_NUMBER.format(value=resolved_text(ctx.with_resolved, NUMBER_KEY))
            return github_step.park(ctx, "misconfigured", reason, [])
        path = resolved_text(ctx.with_resolved, PATH_KEY)
        if not path:
            return github_step.park(ctx, "misconfigured", NO_PATH, [])
        return _read(ctx, found, number, path)


def _read(ctx: StepContext, target: Target, number: int, path: str) -> StepResult:
    lines = [f"> GET issue {target.slug}#{number}"]
    label = resolved_text(ctx.with_resolved, REQUIRE_LABEL_KEY)
    try:
        issue = target.github.issue(target.owner, target.repo, number)
        lines.append(f"{INDENT}{issue.state} · labels: {', '.join(issue.labels) or 'none'}")
        refusal = _refusal(issue, target, label) or _vouched(target, issue, label, lines)
        if refusal is not None:
            return github_step.park(ctx, "misconfigured", refusal, lines)
        lines.append(f"> GET comments {target.slug}#{number}")
        comments = target.github.issue_comments(target.owner, target.repo, number)
    except GitHubError as error:
        lines.extend(github_step.exchange_lines(error))
        reason = (
            MISSING.format(n=number, slug=target.slug)
            if error.status == 404  # noqa: PLR2004 — GitHub's "no such issue"
            else github_step.said(READING.format(n=number), error)
        )
        return github_step.park(ctx, "misconfigured", reason, lines)
    trusted = [c for c in comments if c.association in TRUSTED]
    lines.append(f"{INDENT}{len(comments)} comment(s), {len(trusted)} by trusted authors")
    text = render(issue, trusted, len(comments) - len(trusted), _now(ctx))
    return _write(ctx, path, text, number, lines)


def _write(ctx: StepContext, path: str, text: str, number: int, lines: list[str]) -> StepResult:
    workspace = require_workspace(ctx, ctx.cwd)
    try:
        if workspace.is_link(path):
            return github_step.park(ctx, "misconfigured", LINKED.format(path=path), lines)
        workspace.write(path, text)
    except WorkspaceError:
        return github_step.park(ctx, "misconfigured", OUTSIDE.format(path=path), lines)
    lines.append(f"> wrote {path} ({len(text.encode())} bytes)")
    return github_step.done(ctx, WROTE.format(n=number, path=path), lines, output_ref=path)


def _refusal(issue: Issue, target: Target, label: str) -> str | None:
    if issue.pull_request:
        return IS_PULL.format(n=issue.number, slug=target.slug)
    if issue.state != "open":
        return CLOSED.format(n=issue.number)
    if label and label not in issue.labels:
        return NO_LABEL.format(n=issue.number, label=label)
    return None


def _vouched(target: Target, issue: Issue, label: str, lines: list[str]) -> str | None:
    """`None` when the body was not edited after `label` was last applied; raises
    `GitHubError` when either time cannot be read, which parks the row."""
    if not label:
        return None
    github, n = target.github, issue.number
    labelled = github.label_applied(target.owner, target.repo, n, label)
    edited = github.body_edited_at(target.owner, target.repo, n)
    applied = f"{labelled.at} by {labelled.actor}" if labelled else "never"
    lines.append(f"{INDENT}label {label} applied {applied} · edited {edited or 'never'}")
    if labelled is None:
        return NEVER_LABELLED.format(n=n, label=label)
    if labelled.actor == issue.author and (issue.association or "NONE") not in TRUSTED:
        return SELF_LABELLED.format(n=n, label=label)
    if edited is not None and _instant(edited) > _instant(labelled.at):
        return EDITED.format(n=n, label=label)
    return None


def _instant(text: str) -> datetime:
    return datetime.fromisoformat(text.replace("Z", "+00:00"))


def _now(ctx: StepContext) -> str:
    return ctx.ports.clock.now().isoformat().replace("+00:00", "Z")


def fenced(text: str) -> str:
    """`text` in a fence longer than any backtick run it holds, so it cannot close it. Runs are
    first cut to `MAX_BACKTICKS`, with a note, so the fence stays short and the bound holds."""
    capped = BACKTICKS.sub(lambda run: run.group(0)[:MAX_BACKTICKS], text)
    longest = max((len(run) for run in BACKTICKS.findall(capped)), default=0)
    fence = "`" * max(3, longest + 1)
    block = f"{fence}text\n{capped}\n{fence}"
    return f"{block}\n\n{SHORTENED.format(k=MAX_BACKTICKS)}" if capped != text else block


def _cut(text: str, limit: int) -> tuple[str, bool]:
    encoded = text.encode()
    if len(encoded) <= limit:
        return text, False
    return encoded[:limit].decode(errors="ignore"), True


def render(issue: Issue, comments: Sequence[IssueComment], left_out: int, fetched_at: str) -> str:
    """The file: frontmatter, the fenced body, the fenced trusted comments; bounded."""
    association = issue.association or "NONE"
    front = {
        "number": issue.number,
        "title": issue.title,
        "state": issue.state,
        "labels": list(issue.labels),
        "author": issue.author,
        "author_association": association,
        "url": issue.url,
        "created_at": issue.created_at,
        "updated_at": issue.updated_at,
        "fetched_at": fetched_at,
    }
    # A JSON scalar or array is valid YAML, quoted wherever it needs to be.
    header = "\n".join(f"{k}: {json.dumps(v, ensure_ascii=False)}" for k, v in front.items())
    body, cut = _cut(issue.body.strip() or NO_BODY, MAX_BODY_BYTES)
    report = REPORT.format(author=issue.author, association=association)
    parts = [f"---\n{header}\n---", report, fenced(body)]
    if cut:
        parts.append(CUT.format(limit=MAX_BODY_BYTES))
    parts.append("## Comments")
    if left_out:
        parts.append(LEFT_OUT.format(k=left_out))
    if not comments:
        parts.append(NO_COMMENTS)
    return _with_comments(parts, comments)


def _with_comments(parts: list[str], comments: Sequence[IssueComment]) -> str:
    """Append whole fenced comments while they fit; count the ones that do not."""
    reserve = len(NOT_WRITTEN.format(k=len(comments), limit=MAX_BYTES).encode()) + 4
    size = len("\n\n".join(parts).encode())
    for index, comment in enumerate(comments):
        block = "\n\n".join(
            [
                COMMENT.format(
                    author=comment.author,
                    association=comment.association,
                    at=comment.created_at,
                ),
                fenced(comment.body.strip()),
            ]
        )
        grown = size + 2 + len(block.encode())
        if grown > MAX_BYTES - reserve:
            parts.append(NOT_WRITTEN.format(k=len(comments) - index, limit=MAX_BYTES))
            break
        parts.append(block)
        size = grown
    return "\n\n".join(parts) + "\n"


register(KIND, IssueReadExecutor())
