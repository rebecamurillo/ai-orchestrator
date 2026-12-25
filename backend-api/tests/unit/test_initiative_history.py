"""`initiative_history`: every gate-record line of an initiative's runs, newest first (ARCH-7)."""

from __future__ import annotations

import dataclasses
from base64 import urlsafe_b64encode
from datetime import timedelta
from typing import Any
from uuid import UUID

import pytest

from orchestrator.application.use_cases import history
from orchestrator.application.use_cases.initiative_history import (
    HistoryLine,
    decode_cursor,
    encode_cursor,
    history_page,
    initiative_history,
)
from orchestrator.domain.entities.gate_record import GateRecord
from orchestrator.domain.entities.initiative import FrozenSequence, FrozenWorkflow, Initiative
from orchestrator.domain.entities.run import Run
from orchestrator.domain.errors import Invalid, NotFound
from orchestrator.domain.ids import new_id
from orchestrator.domain.ports.history import HistoryCursor
from tests.unit.application.initiative_read_world import GATE, STATUS_MAP, ReadWorld
from tests.unit.initiative_fixtures import AT

LINES = 120


def record(run: Run, minutes: int, *, id: UUID | None = None, **overrides: Any) -> GateRecord:
    values: dict[str, Any] = {
        "id": id or new_id(),
        "run_id": run.id,
        "at": AT + timedelta(minutes=minutes),
        "event": "start",
        "actor": "machine",
    }
    values.update(overrides)
    return GateRecord(**values)


def stored(world: ReadWorld, run: Run, minutes: int, **overrides: Any) -> GateRecord:
    line = record(run, minutes, **overrides)
    world.records.add(line)
    return line


def keys(lines: list[HistoryLine]) -> list[tuple[object, UUID]]:
    return [(line.record.at, line.record.id) for line in lines]


def test_newest_first_ties_on_id() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    first, second = world.run(initiative), world.run(initiative, position=2, minutes=1)
    low, high = sorted([new_id(), new_id()])
    lines = [
        stored(world, first, 1),
        stored(world, second, 2),
        stored(world, first, 3, id=low),
        stored(world, second, 3, id=high),
        stored(world, first, 4),
    ]

    page = initiative_history(world.ports, initiative.id, cursor=None, limit=50)

    expected = sorted(lines, key=lambda line: (line.at, line.id), reverse=True)
    assert [item.record.id for item in page.items] == [line.id for line in expected]
    assert [item.record.id for item in page.items][1:3] == [high, low]
    assert page.next_cursor is None
    assert page.total == len(lines)


def test_paging_across_pages() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    runs = [world.run(initiative, position=n, minutes=n) for n in range(3)]
    for n in range(LINES):
        stored(world, runs[n % 3], n // 2)

    seen: list[UUID] = []
    sizes: list[int] = []
    cursor: str | None = None
    for _ in range(3):
        page = initiative_history(world.ports, initiative.id, cursor=cursor, limit=50)
        assert page.total == LINES
        sizes.append(len(page.items))
        seen.extend(item.record.id for item in page.items)
        cursor = page.next_cursor

    assert sizes == [50, 50, 20]
    assert cursor is None
    assert len(seen) == len(set(seen)) == LINES
    assert set(seen) == set(world.records.records)


def test_several_rounds_and_step_shown_entry() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    round_one = world.run(initiative, position=0, initiative_round=1)
    round_two = world.run(initiative, position=0, initiative_round=2, minutes=1)
    merge = world.run(initiative, position=1, minutes=2)
    build = world.run(initiative, position=2, minutes=3)
    for minutes, run in enumerate([round_one, round_two, merge, build]):
        stored(world, run, minutes)

    page = initiative_history(world.ports, initiative.id, cursor=None, limit=50)

    by_run = {item.run_id: item for item in page.items}
    assert (by_run[round_one.id].round, by_run[round_one.id].workflow) == (1, 1)
    assert (by_run[round_two.id].round, by_run[round_two.id].workflow) == (2, 1)
    assert by_run[round_two.id].workflow_name == "spec"
    assert (by_run[merge.id].workflow, by_run[merge.id].workflow_name) == (1, "spec")
    assert (by_run[build.id].workflow, by_run[build.id].workflow_name) == (2, "build")


def gate_after_build() -> FrozenSequence:
    def entry(name: str, shown_as: str) -> FrozenWorkflow:
        return FrozenWorkflow(
            workflow=name,
            template=f"p/{name}",
            version=1,
            type="auto",
            shown_as=shown_as,  # type: ignore[arg-type]
            steps=(),
        )

    return FrozenSequence(
        package="p",
        sha="abc123",
        workflows=(entry("spec", "workflow"), entry("build", "workflow"), entry("gate", "step")),
        gate=GATE,
        status_map=STATUS_MAP,
    )


def test_step_shown_entry_reads_preceding_workflow() -> None:
    world = ReadWorld()
    initiative = world.initiative(sequence=gate_after_build())
    gate = world.run(initiative, position=2)
    stored(world, gate, 0)

    page = initiative_history(world.ports, initiative.id, cursor=None, limit=50)

    assert [(item.workflow, item.workflow_name) for item in page.items] == [(2, "build")]


def test_records_port_required() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    stored(world, world.run(initiative), 0)
    ports = dataclasses.replace(world.ports, records=None)

    with pytest.raises(RuntimeError, match="gate-record"):
        initiative_history(ports, initiative.id, cursor=None, limit=50)


def test_reads_only_runs_and_records(monkeypatch: pytest.MonkeyPatch) -> None:
    world = ReadWorld()
    initiative = world.initiative()
    runs = [world.run(initiative, position=n, minutes=n) for n in range(3)]
    for n, run in enumerate(runs):
        stored(world, run, n)
        stored(world, run, n + 10)

    def refuse(*_: object, **__: object) -> None:
        raise AssertionError("history reads no steps or attempts")

    for target, name in [
        (world.steps, "list_for_run"),
        (world.steps, "list_for_run_current"),
        (world.attempts, "list_for_row"),
    ]:
        monkeypatch.setattr(target, name, refuse)
    world.runs.calls.clear()

    page = initiative_history(world.ports, initiative.id, cursor=None, limit=1)

    assert len(page.items) == 1
    assert world.runs.calls == [("list_for_initiative", initiative.id)]
    reads = [call for call in world.records.calls if call[0] == "list_for_run"]
    assert sorted(run_id for _, run_id in reads) == sorted(run.id for run in runs)  # type: ignore[type-var]


def test_unknown_initiative_is_not_found() -> None:
    with pytest.raises(NotFound):
        initiative_history(ReadWorld().ports, new_id(), cursor=None, limit=50)


def test_bad_cursor_refused_before_runs_are_read() -> None:
    world = ReadWorld()
    initiative = world.initiative()
    world.runs.calls.clear()

    with pytest.raises(Invalid):
        initiative_history(world.ports, initiative.id, cursor="%%%", limit=50)
    assert world.runs.calls == []


def test_empty_initiative() -> None:
    world = ReadWorld()
    initiative: Initiative = world.initiative()

    page = initiative_history(world.ports, initiative.id, cursor=None, limit=50)

    assert (page.items, page.next_cursor, page.total) == ([], None, 0)


def lines_of(count: int) -> list[HistoryLine]:
    world = ReadWorld()
    run = world.run(world.initiative())
    return [HistoryLine(record(run, n), run.id, 1, 1, "spec") for n in range(count)]


def test_exact_multiple_ends_without_cursor() -> None:
    lines = lines_of(100)

    first = history_page(lines, after=None, limit=50)
    second = history_page(lines, after=decode_cursor(first.next_cursor), limit=50)

    assert first.next_cursor is not None
    assert (len(second.items), second.next_cursor, second.total) == (50, None, 100)
    assert set(keys(first.items)).isdisjoint(keys(second.items))


def test_cursor_past_the_end() -> None:
    lines = lines_of(3)
    oldest = min(lines, key=lambda line: line.record.at).record

    page = history_page(lines, after=HistoryCursor(oldest.at, oldest.id), limit=50)

    assert (page.items, page.next_cursor, page.total) == ([], None, 3)


def test_encode_cursor_matches_steps_format() -> None:
    line = lines_of(1)[0].record

    token = encode_cursor(line.at, line.id)

    assert token == urlsafe_b64encode(f"{line.at.isoformat()}|{line.id}".encode()).decode()
    assert decode_cursor(token) == history.decode_cursor(token)
    assert decode_cursor(None) is None


def test_naive_timestamp_cursor_refused() -> None:
    naive = urlsafe_b64encode(f"2026-11-24T09:00:00|{new_id()}".encode()).decode()

    with pytest.raises(Invalid):
        decode_cursor(naive)
