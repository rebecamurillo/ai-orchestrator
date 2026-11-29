"""The package page tells a package author where a conversation turn's answer is read from.

A step session opens with the row's own skill, not `senior-session`, so the only text that
reaches a step persona on every turn is the owner's message and the row's `prompts.close`
(issue #29). The page must name the file the orchestrator reads, at its current path.
"""

from __future__ import annotations

from check_guide import parse_page

from orchestrator.application.rules.session import REPLY_FILE
from tests.unit.conftest import REPO_ROOT

PAGE = REPO_ROOT / "guide" / "initiatives" / "package.md"
SECTION = "## The conversation kind"


def _section() -> str:
    meta, body, error = parse_page(PAGE.read_text())
    assert error == "" and meta is not None
    start = body.index(SECTION)
    end = body.find("\n## ", start + len(SECTION))
    return body[start : end if end != -1 else None]


def test_the_conversation_kind_names_the_reply_file() -> None:
    assert f"`{REPLY_FILE}`" in _section()


def test_the_conversation_kind_says_prompts_close_carries_the_reply_instruction() -> None:
    section = _section()
    paragraph = next(part for part in section.split("\n\n") if REPLY_FILE in part)
    assert "`prompts.close`" in paragraph
