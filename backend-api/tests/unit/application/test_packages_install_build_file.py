"""`install_package` with the build shipped as a package file beside the spec and merge files
(Operator decision 2026-12-20: all three initiative templates ship in the package folder), and
a build named by a shipped template, which still installs as before. Fixture packages only.
"""

from __future__ import annotations

from orchestrator.application.use_cases import packages as use_cases
from tests.unit.application.package_fixtures import PATH, SHA, SPEC_GATE_ROW, package_text
from tests.unit.application.package_world import World, files

BUILD_FILE = "name: build\nversion: 1\nsteps:\n" + SPEC_GATE_ROW.format(id="check", success="done")
THREE_FILES = (
    "  - { workflow: spec, template: templates/spec.yaml }\n"
    "  - { workflow: merge, template: templates/merge.yaml }\n"
    "  - { workflow: build, template: templates/build.yaml }\n"
)


def install(world: World):  # type: ignore[no-untyped-def]
    return use_cases.install_package(
        world.ports, world.project.id, repository_id=world.hub.id, path=PATH, ref="main"
    )


def test_a_build_file_installs_under_its_qualified_name_and_pins_its_version() -> None:
    world = World(
        files(package=package_text(sequence=THREE_FILES), **{"templates/build.yaml": BUILD_FILE})
    )

    record = install(world)

    assert world.stored() == [("acme.build", 1), ("acme.merge", 1), ("acme.spec", 1)]
    stored = world.templates.versions[("acme.build", 1)]
    assert (stored.source, stored.package_sha, stored.yaml) == ("package", SHA, BUILD_FILE)
    build = record.declaration.sequence[-1]
    assert (build.workflow, build.template, build.version, build.type, build.shown_as) == (
        "build",
        "acme.build",
        1,
        "auto",
        "workflow",
    )
    assert [(s.id, s.kind) for s in build.steps] == [("check", "automatic")]


def test_a_build_named_by_a_shipped_template_still_installs_unpinned() -> None:
    record = install(World())

    build = record.declaration.sequence[-1]
    assert (build.template, build.version, build.type) == ("shipped-build", None, "auto")
