"""`pr.merge`'s `with`, read and checked once, before anything is asked of GitHub."""

from __future__ import annotations

from dataclasses import dataclass

from orchestrator.application.steps import github_step
from orchestrator.application.steps.context import StepContext, require_env, resolved_text

BRANCH_KEY = "branch"
BASE_KEY = "base"
MODE_KEY = "mode"
METHOD_KEY = "method"
REQUIRE_CHECKS_KEY = "require_checks"
REQUIRED_KEY = "required"
DELETE_BRANCH_KEY = "delete_branch"
WAIT_MIN_KEY = "wait_min"

METHODS = ("merge", "squash", "rebase")
DEFAULT_WAIT_MIN = 60

BAD_METHOD = "pr.merge: method {value!r} is not merge, squash or rebase"
BAD_FLAG = "pr.merge: {key} {value!r} is neither true nor false"
BAD_WAIT = "pr.merge: wait_min {value!r} is not a whole number of minutes"
NO_BRANCH = "pr.merge needs a branch and a base"


@dataclass(frozen=True)
class Options:
    """The row's `with`, read and checked once."""

    branch: str
    base: str
    method: str
    require_checks: bool
    delete_branch: bool
    wait_min: int
    required: tuple[str, ...] = ()


def required_names(value: object) -> tuple[str, ...]:
    """`required` as check names: a YAML list, or one comma-separated string; blanks dropped."""
    items = value if isinstance(value, list | tuple) else str(value or "").split(",")
    names = (str(item).strip() for item in items)
    return tuple(dict.fromkeys(name for name in names if name))


def read_options(ctx: StepContext) -> Options | str:
    """The row's options, or the park reason naming the one that cannot be read."""
    resolved = ctx.with_resolved
    branch = resolved_text(resolved, BRANCH_KEY)
    base = resolved_text(resolved, BASE_KEY) or require_env(ctx).default_branch
    if not branch or not base:
        return NO_BRANCH
    method = resolved_text(resolved, METHOD_KEY) or METHODS[0]
    if method not in METHODS:
        return BAD_METHOD.format(value=method)
    flags: dict[str, bool] = {}
    for key in (REQUIRE_CHECKS_KEY, DELETE_BRANCH_KEY):
        value = github_step.flag(resolved, key, default=True)
        if value is None:
            return BAD_FLAG.format(key=key, value=resolved_text(resolved, key))
        flags[key] = value
    written = resolved_text(resolved, WAIT_MIN_KEY)
    wait_min = github_step.whole_number(written) if written else DEFAULT_WAIT_MIN
    if wait_min is None:
        return BAD_WAIT.format(value=written)
    return Options(
        branch=branch,
        base=base,
        method=method,
        require_checks=flags[REQUIRE_CHECKS_KEY],
        delete_branch=flags[DELETE_BRANCH_KEY],
        wait_min=wait_min,
        required=required_names(resolved.get(REQUIRED_KEY)),
    )
