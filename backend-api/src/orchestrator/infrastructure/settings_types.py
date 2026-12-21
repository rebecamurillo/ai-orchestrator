"""Shipped defaults, the comma-separated readers and the self-contained checks `settings.py`
declares its fields with.

Split out of `settings.py` to keep that module under the 400-line limit; `Settings` is still
the only reader of the environment.
"""

from __future__ import annotations

import hmac
from typing import Annotated

from pydantic import BeforeValidator, Field, SecretStr
from pydantic_settings import NoDecode

from orchestrator.domain.entities.harness import HARNESS_NAMES

#: Shipped defaults for the three list- and mapping-shaped settings, spelled here rather
#: than inline so the field declarations stay one line each. Each equals its `.env.example`
#: value, which `test_settings_defaults.py` proves rather than trusts.
READINESS_MODELS_DEFAULT = {
    "claude": "claude-sonnet-4-6",
    "codex": "gpt-5.4",
    "local": "local-coder",
}
LOCAL_MODELS_DEFAULT = ["local-coder", "local-general"]
#: `Bash` whole, not a list of command families (Operator decision D-1, 2026-10-12): the
#: container is the sandbox, and an instance that lists families parks `blocked` on the first
#: package manager or test runner it forgot — a park no answer can clear. `git push` stays
#: denied by the adapter's own disallow list, which this value cannot widen.
CLAUDE_ALLOWED_TOOLS_DEFAULT = [
    "Task",
    "Bash",
    "Edit",
    "Read",
    "Write",
    "Glob",
    "Grep",
    "Skill",
    "ToolSearch",
]


def split_csv(value: object) -> object:
    """Read a comma-separated environment value as a list, leaving lists alone."""
    if isinstance(value, str):
        return [item.strip() for item in value.split(",") if item.strip()]
    return value


CommaSeparated = Annotated[
    list[str],
    NoDecode,
    BeforeValidator(split_csv),
    Field(min_length=1),
]


def split_pairs(value: object) -> object:
    """Read `name=value,name=value` as a mapping, leaving mappings alone.

    `split_csv`'s shape for a setting that binds something *per* name. Every failure is
    raised here rather than tolerated, because each of them is a name that would silently
    bind nothing: a pair with no `=`, no name, or no value.
    """
    if not isinstance(value, str):
        return value
    pairs: dict[str, str] = {}
    for item in value.split(","):
        if not item.strip():
            continue
        name, separator, bound = item.partition("=")
        if not separator or not name.strip() or not bound.strip():
            raise ValueError(f"{item.strip()!r} is not a `name=value` pair")
        pairs[name.strip()] = bound.strip()
    return pairs


CommaSeparatedPairs = Annotated[
    dict[str, str],
    NoDecode,
    BeforeValidator(split_pairs),
    Field(min_length=1),
]


def covers_every_harness(value: dict[str, str]) -> dict[str, str]:
    """`READINESS_MODELS` names exactly the three harnesses the image installs.

    Missing: that harness's readiness Run would bind no model, which is the failure the
    setting exists to remove — refused here, at start-up, rather than at the dispatch,
    because a partly-filled line looks configured. Extra: a name that is not a harness
    is a typo (`opencode` for `local`), and ignoring it would leave the harness it was
    meant for unbound while the line looks complete.
    """
    missing = [name for name in HARNESS_NAMES if name not in value]
    unknown = sorted(name for name in value if name not in HARNESS_NAMES)
    if missing or unknown:
        raise ValueError(
            f"missing {missing or 'nothing'}, unknown {unknown or 'nothing'} — "
            "one `name=model` pair for each harness the image installs, and no other"
        )
    return value


def read_token_errors(login: SecretStr, read: SecretStr) -> list[str]:
    """A read token equal to the login would make the login a read token too. The message
    names the variables only: it reaches stderr at start-up."""
    read_value = read.get_secret_value()
    if read_value and hmac.compare_digest(read_value.encode(), login.get_secret_value().encode()):
        return [
            "ORCHESTRATOR_READ_TOKEN equals ORCHESTRATOR_TOKEN — set a different value, "
            "or blank ORCHESTRATOR_READ_TOKEN to disable it"
        ]
    return []
