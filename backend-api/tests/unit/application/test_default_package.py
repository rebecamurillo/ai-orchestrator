"""The default package the release ships (`deploy/package/`) installs through the real
`install_package` over the shared fakes, with every shipped template seeded as start-up seeds
it (Operator request 2026-12-20: a default initiative package ships with the release).

Structural only (hard rule 6): no step id, row count or text of a shipped file is named. Every
expectation is read from the package's own `package.yaml` and templates.
"""

from __future__ import annotations

from datetime import UTC, datetime
from pathlib import Path

import yaml

from orchestrator.application.use_cases import packages as use_cases
from orchestrator.application.use_cases.templates import (
    SOURCE_SHIPPED,
    TemplatePorts,
    seed_shipped,
)
from orchestrator.infrastructure.templates_loader import load_shipped_templates
from tests.unit.application.package_fixtures import SHA
from tests.unit.application.package_world import World
from tests.unit.fakes.clock import FakeClock
from tests.unit.fakes.db import FakeUnitOfWork
from tests.unit.fakes.git import FakeGit
from tests.unit.fakes.templates import FakeTemplateVersionRepository

REPO_ROOT = Path(__file__).resolve().parents[4]
PACKAGE_DIR = REPO_ROOT / "deploy" / "package"
SHIPPED_DIR = REPO_ROOT / "templates"
#: Where the package's README tells a client to put the folder in the hub.
HUB_PATH = "package"


def _seeded() -> FakeTemplateVersionRepository:
    templates = FakeTemplateVersionRepository()
    uow = FakeUnitOfWork()
    uow.__enter__()
    ports = TemplatePorts(
        uow=uow, templates=templates, clock=FakeClock(datetime(2026, 12, 20, tzinfo=UTC))
    )
    seed_shipped(ports, load_shipped_templates(SHIPPED_DIR))
    return templates


def _hub_files() -> dict[tuple[str, str], str]:
    return {
        (SHA, f"{HUB_PATH}/{path.relative_to(PACKAGE_DIR).as_posix()}"): path.read_text()
        for path in PACKAGE_DIR.rglob("*")
        if path.is_file()
    }


def _declared() -> dict:  # type: ignore[type-arg]
    return yaml.safe_load((PACKAGE_DIR / "package.yaml").read_text())


def _world() -> World:
    world = World()
    world.templates = _seeded()
    world.git = FakeGit(refs={"main": SHA}, files=_hub_files())
    return world


def test_the_default_package_installs_and_stores_each_file_under_its_qualified_name() -> None:
    world = _world()
    declared = _declared()

    record = use_cases.install_package(
        world.ports, world.project.id, repository_id=world.hub.id, path=HUB_PATH, ref="main"
    )

    assert record.name == declared["name"]
    files = [e for e in declared["sequence"] if str(e["template"]).endswith(".yaml")]
    expected = sorted((f"{declared['name']}.{Path(e['template']).stem}", 1) for e in files)
    assert files and world.stored() == expected
    for entry, frozen in zip(declared["sequence"], record.declaration.sequence, strict=True):
        assert frozen.workflow == entry["workflow"]


def test_every_shipped_name_the_package_names_is_a_shipped_template() -> None:
    world = _world()
    shipped = world.templates.names_with_source(SOURCE_SHIPPED)

    named = [e["template"] for e in _declared()["sequence"] if not e["template"].endswith(".yaml")]

    assert set(named) <= set(shipped)


def test_an_auto_entry_follows_the_spec_and_each_file_entry_is_pinned() -> None:
    # Revised for the Operator decision of 2026-12-20 (all three initiative templates ship in
    # the package folder): the build may be a package file, so the non-empty shipped-name
    # assertion above moved here as "a build exists after the spec", whichever form it takes.
    world = _world()

    sequence = use_cases.install_package(
        world.ports, world.project.id, repository_id=world.hub.id, path=HUB_PATH, ref="main"
    ).declaration.sequence

    first_auto = next(i for i, e in enumerate(sequence) if e.type == "auto")
    assert any(e.type == "interactive" for e in sequence[:first_auto])
    files = {e["workflow"] for e in _declared()["sequence"] if e["template"].endswith(".yaml")}
    assert all(e.version is not None for e in sequence if e.workflow in files)


def test_every_path_a_conversation_row_names_is_a_file_of_the_package() -> None:
    for entry in _declared()["sequence"]:
        if not str(entry["template"]).endswith(".yaml"):
            continue
        document = yaml.safe_load((PACKAGE_DIR / entry["template"]).read_text())
        for step in document["steps"]:
            if step.get("uses") != "conversation":
                continue
            for key in ("skill", "persona"):
                path = step["with"][key]
                assert path.startswith(f"{HUB_PATH}/"), (step["id"], key, path)
                assert (PACKAGE_DIR / path.removeprefix(f"{HUB_PATH}/")).is_file(), path
