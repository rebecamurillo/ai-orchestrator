"""Replacing a secret's value with a marker in text about to leave this process (AD-5, AD-34).

An empty token replaces nothing. `str.replace` with an empty needle inserts the marker
between every character, which would make every message unreadable.

`redact_all` finds every occurrence of every value in the original text, merges the spans
that overlap or touch, and writes one marker per merged span. Replacing one value after the
other would leave a fragment when two values overlap (`abcd` and `cdef` in `abcdef`), and
could match a value inside a marker it had already written.
"""

from __future__ import annotations

import json
from collections.abc import Callable, Iterable
from typing import Any
from uuid import UUID

#: What a secret looks like once it has been removed. It says nothing about the value:
#: not its length, not its prefix, not which secret it was.
REDACTION = "***"

#: The shortest line of a multi-line value that is redacted on its own.
MIN_LINE = 8

#: `(run_id, text) → text` without the Run's Project values and the instance credentials.
#: The composition root builds it, so the application layer never holds the credentials.
TextRedactor = Callable[[UUID, str], str]


def redact(text: str, token: str) -> str:
    """`text` with every occurrence of `token` replaced by `REDACTION`."""
    if not token:
        return text
    return text.replace(token, REDACTION)


def _spans[S: (str, bytes)](haystack: S, needles: Iterable[S]) -> list[tuple[int, int]]:
    found: list[tuple[int, int]] = []
    for needle in {n for n in needles if n}:
        start = haystack.find(needle)
        while start != -1:
            found.append((start, start + len(needle)))
            start = haystack.find(needle, start + 1)
    merged: list[tuple[int, int]] = []
    for start, end in sorted(found):
        if merged and start <= merged[-1][1]:
            merged[-1] = (merged[-1][0], max(merged[-1][1], end))
        else:
            merged.append((start, end))
    return merged


def _replaced[S: (str, bytes)](haystack: S, needles: Iterable[S], marker: S) -> S:
    parts: list[S] = []
    last = 0
    for start, end in _spans(haystack, needles):
        parts += [haystack[last:start], marker]
        last = end
    parts.append(haystack[last:])
    return haystack[:0].join(parts)


def redact_all(text: str, values: Iterable[str]) -> str:
    """`text` with every non-blank value replaced, one marker per merged span."""
    return _replaced(text, values, REDACTION)


def redact_tree(value: Any, values: Iterable[str]) -> Any:
    """A JSON-safe value with every string leaf in it redacted. Mapping keys are kept as they
    are: a reader looks a field up by its key, and a short value would rename it."""
    values = tuple(values)
    if isinstance(value, dict):
        return {k: redact_tree(v, values) for k, v in value.items()}
    if isinstance(value, list):
        return [redact_tree(item, values) for item in value]
    return redact_all(value, values) if isinstance(value, str) else value


def redact_all_bytes(data: bytes, values: Iterable[str]) -> bytes:
    """The same on raw bytes, each value matched by its UTF-8 bytes: bytes that are not
    valid UTF-8 are kept as they are."""
    return _replaced(data, (v.encode("utf-8") for v in values), REDACTION.encode("utf-8"))


def _escaped(text: str) -> set[str]:
    return {json.dumps(text)[1:-1], json.dumps(text, ensure_ascii=False)[1:-1]}


def redaction_forms(values: Iterable[str]) -> tuple[str, ...]:
    """Every text a Project value may take in a log (issue #157), for `redact_all`.

    A stream-json log holds tool output inside JSON strings, often a JSON string inside a
    JSON string. So each value is matched as written, JSON-escaped with and without
    `ensure_ascii`, and escaped once more. A value of more than one line (a PEM key, a
    service-account JSON) printed by a shell is read back one line at a time, so each of its
    lines, stripped, is a form of its own, escaped the same way, when it is at least
    `MIN_LINE` characters long.

    The limit: a shorter line of a multi-line value (a bare `}` or `-----`) is not redacted
    on its own, because matching it would destroy the log. Such a line carries little of
    the value; the whole value, and its long lines, are still matched.
    """
    forms: set[str] = set()
    for value in values:
        if not value:
            continue
        bases = {value}
        lines = value.splitlines()
        if len(lines) > 1:
            bases |= {ln.strip() for ln in lines if len(ln.strip()) >= MIN_LINE}
        for base in bases:
            once = _escaped(base)
            forms |= {base, *once, *(twice for each in once for twice in _escaped(each))}
    return tuple(sorted(forms, key=lambda f: (-len(f), f)))
