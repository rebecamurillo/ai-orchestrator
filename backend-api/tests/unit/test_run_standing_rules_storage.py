"""`run.standing_rules`: the column, its mapping, and the revision that adds it (issue #99)."""

from __future__ import annotations

import ast
from pathlib import Path

from orchestrator.domain.ids import new_id
from orchestrator.domain.values import StandingRule
from orchestrator.infrastructure.db.models.run import RunRow
from orchestrator.infrastructure.db.repositories.runs import MUTABLE_COLUMNS, row_values, to_entity
from tests.unit.application.writer_fixtures import build_run
from tests.unit.fakes.clock import EPOCH

MIGRATION = Path(__file__).parents[2] / "alembic" / "versions" / "0051_run_standing_rules.py"


def a_rule(path: str | None = "stories[0].build") -> StandingRule:
    return StandingRule(id=new_id(), text="add only", path=path, at=EPOCH)


def test_a_new_run_holds_no_rule() -> None:
    assert build_run().standing_rules == ()


def test_the_rules_round_trip_through_the_row_in_their_order() -> None:
    rules = (a_rule(), a_rule(None))
    run = build_run("needs_you", standing_rules=rules)

    stored = row_values(run)["standing_rules"]

    assert stored == [rule.model_dump(mode="json") for rule in rules]
    assert isinstance(stored[0]["id"], str)
    assert to_entity(RunRow(**row_values(run))).standing_rules == rules


def test_a_row_the_database_has_not_filled_yet_reads_none() -> None:
    stored = RunRow(**row_values(build_run("running")))
    stored.standing_rules = None  # type: ignore[assignment]

    assert to_entity(stored).standing_rules == ()


def test_the_column_is_not_null_with_an_empty_list_default_and_is_written_by_update() -> None:
    column = RunRow.__table__.c.standing_rules

    assert column.nullable is False
    assert "'[]'::jsonb" in str(column.server_default.arg)  # type: ignore[union-attr]
    assert "standing_rules" in MUTABLE_COLUMNS


def test_migration_0051_adds_the_column_after_0050() -> None:
    source = MIGRATION.read_text()
    assigned = {
        node.target.id: ast.literal_eval(node.value)
        for node in ast.parse(source).body
        if isinstance(node, ast.AnnAssign) and isinstance(node.target, ast.Name) and node.value
    }

    assert assigned["revision"] == "0051_run_standing_rules"
    assert assigned["down_revision"] == "0050_chat_build_notice"
    assert '"standing_rules"' in source
    assert "server_default=sa.text(\"'[]'::jsonb\")" in source
    assert "nullable=False" in source
