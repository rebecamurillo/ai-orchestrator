"""`git.submodule`'s `recursive` key (issue #89 A2, 2026-12-23): the update form's, a literal
boolean, never beside the checkout form's keys, and carried to the row as written."""

from __future__ import annotations

from orchestrator.application.steps import SUBMODULE_UPDATE_KEYS
from orchestrator.application.templates.model import INVALID_SUBMODULE_FORM, INVALID_VALUE
from tests.unit.application.templates.test_submodule_kind import HUB, errors, planned

BARE_UPDATE = """  - id: members
    uses: git.submodule
    gate: deterministic
"""


def with_update(params: str) -> str:
    return HUB.replace(
        BARE_UPDATE,
        f"""  - id: members
    uses: git.submodule
    with: {params}
    gate: deterministic
""",
    )


SHALLOW = with_update("{ recursive: false }")
CHECKOUT = """    with: { workdir: "{{workdir}}", branch: "{{branch}}", base: "main" }"""


def test_recursive_false_validates_alone_and_beside_update() -> None:
    assert errors(SHALLOW) == []
    assert errors(with_update("{ update: true, recursive: true }")) == []


def test_recursive_belongs_to_the_update_form() -> None:
    assert SUBMODULE_UPDATE_KEYS == frozenset({"update", "recursive"})


def test_recursive_beside_the_checkout_keys_is_the_mixed_form_error() -> None:
    mixed = HUB.replace(
        CHECKOUT, """    with: { recursive: false, workdir: "{{workdir}}", branch: "{{branch}}" }"""
    )

    assert [error.reason for error in errors(mixed)] == [INVALID_SUBMODULE_FORM]


def test_a_recursive_that_is_not_a_boolean_is_an_invalid_value_at_its_line() -> None:
    found = errors(with_update('{ recursive: "no" }'))

    assert [error.reason for error in found] == [INVALID_VALUE]
    line = next(n for n, text in enumerate(HUB.splitlines(), 1) if text == "  - id: members") + 2
    assert found[0].line == line


def test_the_planned_row_carries_the_boolean_as_written() -> None:
    row = next(entry for entry in planned(SHALLOW).rows if entry.path == "members")

    assert row.with_resolved["recursive"] is False
