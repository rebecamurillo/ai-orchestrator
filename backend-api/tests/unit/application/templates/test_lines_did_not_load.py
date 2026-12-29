"""`load_with_lines` tells "did not load" from "loaded, not a mapping" (issue #49, 2026-12-29)."""

from __future__ import annotations

from orchestrator.application.templates.lines import load_with_lines


def test_a_text_that_does_not_parse_did_not_load() -> None:
    loaded = load_with_lines("a: b: c\n")
    assert loaded.root is None
    assert loaded.loaded is False
    assert loaded.line == 1


def test_a_text_the_loader_cannot_construct_did_not_load() -> None:
    loaded = load_with_lines("a: !!python/object:os.system x\n")
    assert loaded.root is None
    assert loaded.loaded is False


def test_a_sequence_loaded_but_is_not_a_mapping() -> None:
    loaded = load_with_lines("- x\n")
    assert loaded.root is None
    assert loaded.loaded is True


def test_a_mapping_loaded() -> None:
    loaded = load_with_lines("status: done\n")
    assert loaded.root is not None
    assert loaded.loaded is True
