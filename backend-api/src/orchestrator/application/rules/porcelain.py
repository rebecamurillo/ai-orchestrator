"""One `git status --porcelain` (v1) line as its status code and the path, or two, it names.

Git wraps a path holding a space, a `"`, a `\\` or a control character in double quotes and
C-escapes it, `core.quotePath=false` or not — that setting only stops the octal escapes of
non-ASCII bytes (issue #130, 2026-12-31). A path read without unquoting is a different string
from the one the anchor set and the `AGENTS.md` basename are compared against, so every
parser of porcelain text reads its paths through `entry`. Pure.
"""

from __future__ import annotations

#: Where the path starts on a porcelain line: `XY path`, two status letters and a space.
STATUS_PREFIX = 3

#: How porcelain writes a rename or a copy — the only two lines that carry two paths.
RENAME_ARROW = " -> "
RENAMED = "R"
COPIED = "C"

QUOTE = '"'
BACKSLASH = "\\"
OCTAL_DIGITS = 3
OCTAL_BASE = 8
OCTAL = frozenset("01234567")

#: The single-letter C escapes git writes, as the bytes they stand for.
ESCAPES: dict[str, int] = {
    '"': 0x22,
    "\\": 0x5C,
    "a": 0x07,
    "b": 0x08,
    "t": 0x09,
    "n": 0x0A,
    "v": 0x0B,
    "f": 0x0C,
    "r": 0x0D,
}


class StagedPath(str):
    """One path the commit guard staged, exactly as git named it — never a joined rename.

    `git_commit.py` hands each end of a rename over as its own `StagedPath`, so
    `protected_paths._staged` reads every one as a single path, ` -> ` in its name or not.
    `ProtectedPaths.check(changed=…)` keeps its frozen `Sequence[str]` signature; this type
    is the only way an entry says it is one path.
    """

    __slots__ = ()


def entry(line: str) -> tuple[str, tuple[str, ...]]:
    """`line`'s status code and its unquoted paths: two for a rename or a copy, else one.

    The arrow of a rename is looked for outside quotes only, so a quoted end that holds
    ` -> ` stays one path; a line with no arrow is one path whatever its code.
    """
    code, rest = line[:STATUS_PREFIX].strip(), line[STATUS_PREFIX:].strip()
    two = RENAMED in code or COPIED in code
    if rest.startswith(QUOTE):
        first, after = _quoted(rest)
    elif two and RENAME_ARROW in rest:
        first, after = rest.split(RENAME_ARROW, 1)
        after = RENAME_ARROW + after
    else:
        first, after = rest, ""
    if two and after.startswith(RENAME_ARROW):
        second = after[len(RENAME_ARROW) :]
        return code, (first, _quoted(second)[0] if second.startswith(QUOTE) else second)
    return code, (first,)


def _quoted(text: str) -> tuple[str, str]:
    """The C string `text` opens with, decoded, and what follows its closing quote.

    The escapes are collected as bytes and decoded as UTF-8, since `\\ooo` spells one byte
    of a multi-byte character; an undecodable byte survives as a surrogate. An unterminated
    string is not one git writes, and is returned as it came.
    """
    raw = bytearray()
    index = 1
    while index < len(text):
        char = text[index]
        if char == QUOTE:
            return raw.decode("utf-8", "surrogateescape"), text[index + 1 :]
        octal = text[index + 1 : index + 1 + OCTAL_DIGITS]
        if char == BACKSLASH and len(octal) == OCTAL_DIGITS and OCTAL.issuperset(octal):
            raw.append(int(octal, OCTAL_BASE))
            index += 1 + OCTAL_DIGITS
            continue
        if char == BACKSLASH and text[index + 1 : index + 2] in ESCAPES:
            raw.append(ESCAPES[text[index + 1]])
            index += 2
            continue
        raw.extend(char.encode("utf-8", "surrogateescape"))
        index += 1
    return text, ""
