"""The `pr.open` kind: the pull request `branch → base` on GitHub, opened or brought up to date.

An agent holds no GitHub credential (AD-5), so the pull request is opened by this engine row
with the backend's token. One branch has at most one open pull request per base: an open one
is reused and its title and body replaced, so a `retry` never opens a second.

- Title: `with.title`; else the first `# ` line of `body_file`, left out of the body; else
  the branch name.
- Body: the rest of `body_file`. With `closes`, a last line `Closes #N` unless the body already
  closes that number. Bounded at GitHub's limit with a note, never refused for its length.

GitHub refusing (no commits between the branches, a missing base, a token without the
permission) parks `misconfigured` with GitHub's message: each is fixed outside the Run, then
`retry` runs the row again from the top.
"""

from __future__ import annotations

import re

from orchestrator.application.steps import github_step
from orchestrator.application.steps.context import (
    StepContext,
    require_env,
    require_workspace,
    resolved_text,
)
from orchestrator.application.steps.github_step import Target
from orchestrator.application.steps.registry import register
from orchestrator.application.steps.step_log import INDENT
from orchestrator.domain.ports.github import GitHubError, PullRequest
from orchestrator.domain.ports.workspace import WorkspaceError
from orchestrator.domain.values import StepResult

KIND = "pr.open"

BRANCH_KEY = "branch"
BASE_KEY = "base"
BODY_FILE_KEY = "body_file"
TITLE_KEY = "title"
CLOSES_KEY = "closes"

#: GitHub's limit on a pull request body, in characters.
MAX_BODY = 65_536

NO_BRANCH = "pr.open needs a branch and a base"
NOT_A_NUMBER = "pr.open: closes {value!r} is not an issue number"
NO_FILE = "pr.open: body_file {path} does not exist in the worktree"
OUTSIDE = "pr.open: body_file {path} is outside the worktree"
LINKED = "pr.open: body_file {path} is a symbolic link, or lies under one; it is not read"
OPENING = "opening the pull request {head} → {base}"
OPENED = "opened pull request #{n}: {url}"
UPDATED = "updated pull request #{n}: {url}"
CUT = "\n\n> Cut at {limit} characters by the orchestrator; the full text is {path} on the branch."
CLOSES_LINE = "Closes #{n}"
HEADING = "# "


def closes_already(body: str, number: int) -> bool:
    """Whether `body` holds one of GitHub's closing keywords for `#number`."""
    pattern = rf"\b(?:close[sd]?|fix(?:e[sd])?|resolve[sd]?)\b:?\s+#{number}\b"
    return re.search(pattern, body, re.IGNORECASE) is not None


def title_and_body(text: str, title: str, branch: str) -> tuple[str, str]:
    """The pull request's title and body from the row's `title` and the body file's text."""
    if title:
        return title, text.strip()
    lines = text.splitlines()
    for index, line in enumerate(lines):
        if line.startswith(HEADING):
            rest = "\n".join(lines[:index] + lines[index + 1 :])
            return line[len(HEADING) :].strip(), rest.strip()
    return branch, text.strip()


def full_body(body: str, closes: int | None, body_file: str) -> str:
    """`body`, cut to fit GitHub's limit when it must, then the closing line when it is owed."""
    tail = ""
    if closes is not None and not closes_already(body, closes):
        tail = CLOSES_LINE.format(n=closes)
    separator = "\n\n" if body and tail else ""
    if len(body) + len(separator) + len(tail) > MAX_BODY:
        note = CUT.format(limit=MAX_BODY, path=body_file or "the body file")
        body = body[: MAX_BODY - len(note) - len(separator) - len(tail)] + note
    return f"{body}{separator}{tail}"


class PrOpenExecutor:
    """Open or update the branch's pull request and record its URL."""

    def execute(self, ctx: StepContext) -> StepResult:
        found = github_step.target(ctx, KIND)
        if isinstance(found, str):
            return github_step.park(ctx, "misconfigured", found, [])
        branch = resolved_text(ctx.with_resolved, BRANCH_KEY)
        base = resolved_text(ctx.with_resolved, BASE_KEY) or require_env(ctx).default_branch
        if not branch or not base:
            return github_step.park(ctx, "misconfigured", NO_BRANCH, [])
        written = resolved_text(ctx.with_resolved, CLOSES_KEY)
        closes = github_step.whole_number(written) if written else None
        if written and closes is None:
            return github_step.park(ctx, "misconfigured", NOT_A_NUMBER.format(value=written), [])
        body_file = resolved_text(ctx.with_resolved, BODY_FILE_KEY)
        text = _body_text(ctx, body_file)
        if isinstance(text, StepResult):
            return text
        title, body = title_and_body(text, resolved_text(ctx.with_resolved, TITLE_KEY), branch)
        return _open(ctx, found, branch, base, title=title, body=full_body(body, closes, body_file))


def _body_text(ctx: StepContext, body_file: str) -> str | StepResult:
    """The body file's text, `""` when the row names none, or the park saying it is unreadable."""
    if not body_file:
        return ""
    workspace = require_workspace(ctx, ctx.cwd)
    try:
        # An agent wrote this tree: a link could point the body at any file the backend can
        # read (its environment included), which would then be posted as a public text.
        if workspace.is_link(body_file):
            return github_step.park(ctx, "misconfigured", LINKED.format(path=body_file), [])
        text = workspace.read(body_file)
    except WorkspaceError:
        return github_step.park(ctx, "misconfigured", OUTSIDE.format(path=body_file), [])
    if text is None:
        return github_step.park(ctx, "misconfigured", NO_FILE.format(path=body_file), [])
    return text


def _open(  # noqa: PLR0913 — the repository, the two branches and the text are one request
    ctx: StepContext, target: Target, branch: str, base: str, *, title: str, body: str
) -> StepResult:
    lines = [f"> GET open pulls {target.slug} head {branch}"]
    github = target.github
    try:
        open_now = github.pulls(target.owner, target.repo, branch, "open")
        reused = next((pr for pr in open_now if pr.base == base), None)
        lines.append(f"{INDENT}{'#' + str(reused.number) if reused else 'none'} → {base}")
        pr: PullRequest
        if reused is not None:
            lines.append(f"> PATCH pull #{reused.number} title and body ({len(body)} chars)")
            pr = github.update_pull(
                target.owner, target.repo, reused.number, title=title, body=body
            )
        else:
            lines.append(f"> POST pull {branch} → {base} ({len(body)} chars)")
            pr = github.create_pull(
                target.owner, target.repo, head=branch, base=base, title=title, body=body
            )
    except GitHubError as error:
        lines.extend(github_step.exchange_lines(error))
        reason = github_step.said(OPENING.format(head=branch, base=base), error)
        return github_step.park(ctx, "misconfigured", reason, lines)
    lines.append(f"{INDENT}{pr.url}")
    said = UPDATED if reused is not None else OPENED
    return github_step.done(ctx, said.format(n=pr.number, url=pr.url), lines, output_ref=pr.url)


register(KIND, PrOpenExecutor())
