"""The initiative gate is the `spec-gate` row of an interactive template; an `auto` template's
`spec-gate` rows are a build's own per-epic checks and are neither counted nor refused
(Operator decision 2026-12-20: a package may ship its build template as a package file).
Fixtures are owned here, never `templates/*.yaml` (hard rule 6).
"""

from __future__ import annotations

from orchestrator.application.packages import declaration as d
from orchestrator.application.templates.validate import validate
from tests.unit.application.package_fixtures import SPEC_GATE_ROW, package_text, spec_text
from tests.unit.fakes.templates import FakeTemplateVersionRepository

PKG = "pkg"


def build_file(success: str = "done") -> str:
    """An `auto` build template holding one per-epic `spec-gate` row."""
    return "name: build\nversion: 1\nsteps:\n" + SPEC_GATE_ROW.format(id="check", success=success)


def parsed(text: str):  # type: ignore[no-untyped-def]
    result = validate(text, templates=FakeTemplateVersionRepository([]))
    assert result.template is not None, result.errors
    return result.template


def problems(*own: tuple[str, str]) -> list[d.PackageProblem]:
    package = d.parse_package(package_text(), f"{PKG}/package.yaml")
    return d.gate_problems([(f"{PKG}/{name}", parsed(text)) for name, text in own], package, PKG)


def test_the_build_fixture_is_auto_and_holds_a_spec_gate_row() -> None:
    template = parsed(build_file())
    assert template.type == "auto"
    assert [step.id for step in d.entry_steps(template)] == ["check"]


def test_a_gate_row_and_a_build_files_per_epic_check_install() -> None:
    assert problems(("spec.yaml", spec_text()), ("build.yaml", build_file())) == []


def test_an_auto_row_listing_the_gate_words_is_not_the_gate_either() -> None:
    assert problems(("spec.yaml", spec_text()), ("build.yaml", build_file("pass, fail"))) == []


def test_only_an_auto_spec_gate_row_is_no_gate_and_says_why() -> None:
    found = problems(("spec.yaml", spec_text(gate=False)), ("build.yaml", build_file()))

    assert found == [
        d.PackageProblem(
            f"{PKG}/package.yaml",
            "no spec-gate row in the package's templates"
            " (a spec-gate row of an auto template is a build's own check, not the gate)",
        )
    ]


def test_two_gate_rows_still_refuse_beside_a_build_file() -> None:
    found = problems(
        ("a.yaml", spec_text()), ("b.yaml", spec_text("b")), ("build.yaml", build_file())
    )

    assert len(found) == 1
    assert found[0].reason == "more than one spec-gate row: pkg/a.yaml:gate, pkg/b.yaml:gate"


def test_a_gate_row_missing_a_word_still_refuses_beside_a_build_file() -> None:
    found = problems(("spec.yaml", spec_text(gate_success="pass")), ("build.yaml", build_file()))

    assert found == [
        d.PackageProblem(
            f"{PKG}/spec.yaml", "spec-gate row gate does not list gate word fail in expect.success"
        )
    ]
