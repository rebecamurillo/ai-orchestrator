"""Replacing a secret's value with a marker in text about to leave this process (AD-5, AD-34).

An empty token replaces nothing. `str.replace` with an empty needle inserts the marker
between every character, which would make every message unreadable.
"""

from __future__ import annotations

from collections.abc import Iterable

#: What a secret looks like once it has been removed. It says nothing about the value:
#: not its length, not its prefix, not which secret it was.
REDACTION = "***"


def redact(text: str, token: str) -> str:
    """`text` with every occurrence of `token` replaced by `REDACTION`."""
    if not token:
        return text
    return text.replace(token, REDACTION)


def redact_all(text: str, values: Iterable[str]) -> str:
    """`text` with every non-blank value replaced, longest first: a value that is a prefix of
    another would otherwise leave the longer value's tail in clear."""
    for value in sorted({v for v in values if v}, key=len, reverse=True):
        text = text.replace(value, REDACTION)
    return text
