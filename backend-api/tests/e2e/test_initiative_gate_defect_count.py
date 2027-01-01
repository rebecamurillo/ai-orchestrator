"""The DEFECTS count of a gate turn against the running stack (issue #146, 2027-01-01).

The unit suite proves `defect_count` on texts it writes. What only the running stack settles:
the gate's body stored on its row in Postgres, passed to round 2 as the owner's first turn and
read back by `GET /initiatives/{id}`, counts only the blocking findings, not the bullets of the
`## Build carry-overs` and `## Nits` sections the gate also writes.

The hub, package and templates are `test_initiative_advance`'s fixture package with this
module's own gate result (hard rule 6: no shipped template or package is read). Every
initiative is cancelled when its test ends.
"""

from __future__ import annotations

from collections.abc import Iterator

import httpx
import pytest

from orchestrator.infrastructure.settings import Settings
from tests.e2e.test_initiative_advance import (
    Hub,
    close_intake,
    detail_of,
    ended,
    parked,
    run_at,
    spec_run_id,
)
from tests.e2e.test_initiatives import TIMEOUT_SECONDS, wait_for

GATE_WITH_CARRY_OVERS = (
    "---\nstatus: fail\nowners: [intake]\n---\n"
    "- intake: the scope names no user\n"
    "- intake: no success measure\n\n"
    "## Build carry-overs\n"
    "- 1-2 AC3: the export test is missing\n"
    "- 2-1 AC1: the empty state is untested\n\n"
    "## Nits\n"
    "- 1-1: wording of the title\n"
)
BLOCKING = 2
ROUND_TWO = 2


@pytest.fixture
def hub(stack: str, bearer: dict[str, str]) -> Iterator[Hub]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=TIMEOUT_SECONDS) as api:
        made = Hub(api, Settings(), gate=GATE_WITH_CARRY_OVERS)
        try:
            yield made
        finally:
            made.cleanup()


def test_a_gate_turn_counts_only_the_blocking_defects_of_the_gate_result(hub: Hub) -> None:
    api = hub.api
    created = hub.new()
    spec_id = spec_run_id(created)

    close_intake(api, spec_id)

    assert ended(api, spec_id)["run"]["status"] == "done"
    round_two = run_at(api, created["id"], ROUND_TWO, 0)
    parked(api, round_two["id"], "conversation", "intake")
    detail = wait_for(
        lambda: detail_of(api, created["id"]),
        lambda found: any(
            turn["author"] == "gate"
            for workflow in found["workflows"]
            for step in workflow["steps"]
            if step["id"] == "intake"
            for turn in step["turns"]
        ),
        "the round-2 intake turn reading author gate",
    )
    intake = next(s for s in detail["workflows"][0]["steps"] if s["id"] == "intake")
    [gate_turn] = [turn for turn in intake["turns"] if turn["author"] == "gate"]
    assert (gate_turn["round"], gate_turn["defects"], gate_turn["owner"]) == (
        ROUND_TWO,
        BLOCKING,
        "intake",
    )
