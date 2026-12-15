"""The workspace's two read-only additions against the running stack (initiative
orchestrator-ui-rebuild, epic 3, SPEC CAP-1 and CAP-5; ARCH-1, ARCH-7).

The unit suite proves the totals and the history merge over the shared fakes. What only the
running stack settles: a real initiative, walked by the real engine to its first conversation
stop on the `fake` harness, is served with `runs[].workflow`, `wall_clock_seconds`, `cost_usd`
equal to the run-scope `cost.gateway` value `GET /runs/{id}/metrics` serves, and `totals`; and
`GET /initiatives/{id}/history` serves the same gate-record lines the run detail holds, newest
first, cursor-paged, with its refusals as problem+json.

The hub package is the fixture `test_initiatives.py` writes (hard rule 6: no shipped template
is read); every initiative created here is cancelled when its test ends.
"""

from __future__ import annotations

from collections.abc import Iterator
from datetime import datetime
from decimal import Decimal
from typing import Any
from uuid import uuid4

import httpx
import pytest

from orchestrator.infrastructure.settings import Settings
from tests.e2e.test_initiatives import (
    HTTP_NOT_FOUND,
    HTTP_OK,
    HTTP_UNPROCESSABLE,
    INITIATIVES,
    TIMEOUT_SECONDS,
    Hub,
    run_detail,
    spec_run_id,
    your_turn,
)
from tests.e2e.test_run_creation import RUNS

#: Start and the first park: the least a parked spec Run has written.
LEAST_LINES = 2
PROBLEM_JSON = "application/problem+json"
GATE_RECORD_FIELDS = {"id", "at", "path", "event", "actor", "text", "attempt_n", "mode"}
HISTORY_FIELDS = GATE_RECORD_FIELDS | {"run_id", "round", "workflow", "workflow_name"}


@pytest.fixture(scope="module")
def settings(stack: str) -> Settings:
    return Settings()


@pytest.fixture(scope="module")
def api(stack: str, bearer: dict[str, str]) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=TIMEOUT_SECONDS) as client:
        yield client


@pytest.fixture
def hub(api: httpx.Client, settings: Settings) -> Iterator[Hub]:
    made = Hub(api, settings)
    yield made
    made.cleanup()


def history(api: httpx.Client, initiative_id: str, **params: str) -> httpx.Response:
    return api.get(f"{INITIATIVES}/{initiative_id}/history", params=params)


def history_page(api: httpx.Client, initiative_id: str, **params: str) -> dict[str, Any]:
    response = history(api, initiative_id, **params)
    assert response.status_code == HTTP_OK, response.text
    return dict(response.json())


def run_scope_gateway(api: httpx.Client, run_id: str) -> dict[str, Any] | None:
    response = api.get(f"{RUNS}/{run_id}/metrics")
    assert response.status_code == HTTP_OK, response.text
    return next(
        (
            item
            for item in response.json()["items"]
            if item["metric_id"] == "cost.gateway" and item["scope_type"] == "run"
        ),
        None,
    )


def order_key(item: dict[str, Any]) -> tuple[datetime, str]:
    return datetime.fromisoformat(item["at"].replace("Z", "+00:00")), item["id"]


def parked(api: httpx.Client, hub: Hub) -> dict[str, Any]:
    initiative = hub.new(f"Workspace {uuid4().hex[:8]}")
    return your_turn(api, str(initiative["id"]))


# ── CAP-1: the initiative read's run figures and totals (ARCH-1) ───────────────────────


def test_the_initiative_read_serves_each_runs_workflow_duration_and_gateway_cost(
    api: httpx.Client, hub: Hub
) -> None:
    detail = parked(api, hub)

    [run] = detail["runs"]
    assert run["workflow"] == 1
    assert run["position"] == 0
    assert isinstance(run["wall_clock_seconds"], int)
    assert run["wall_clock_seconds"] >= 0

    gateway = run_scope_gateway(api, run["id"])
    if gateway is None or gateway["value_num"] is None:
        assert run["cost_usd"] is None
        assert (run["cost_partial_n"], run["cost_partial_m"]) == (None, None)
    else:
        assert Decimal(run["cost_usd"]) == Decimal(gateway["value_num"])
        if gateway["missing"] == "partial":
            assert (run["cost_partial_n"], run["cost_partial_m"]) == (
                gateway["partial_n"],
                gateway["partial_m"],
            )
        else:
            assert (run["cost_partial_n"], run["cost_partial_m"]) == (None, None)


def test_the_totals_add_up_the_runs_one_entry_per_shown_workflow(
    api: httpx.Client, hub: Hub
) -> None:
    detail = parked(api, hub)
    totals = detail["totals"]
    runs = detail["runs"]

    figures = [Decimal(r["cost_usd"]) for r in runs if r["cost_usd"] is not None]
    assert totals["cost_unrecorded_runs"] == sum(1 for r in runs if r["cost_usd"] is None)
    assert totals["cost_partial_runs"] == sum(1 for r in runs if r["cost_partial_n"] is not None)
    if figures:
        assert Decimal(totals["cost_usd"]) == sum(figures)
    else:
        assert totals["cost_usd"] is None

    positions = [w["position"] for w in detail["workflows"]]
    assert [entry["position"] for entry in totals["by_workflow"]] == positions
    for entry in totals["by_workflow"]:
        mine = [r for r in runs if r["workflow"] == entry["position"]]
        shares = [Decimal(r["cost_usd"]) for r in mine if r["cost_usd"] is not None]
        assert (Decimal(entry["cost_usd"]) if entry["cost_usd"] else None) == (
            sum(shares) if shares else None
        )
        assert entry["partial_runs"] == sum(1 for r in mine if r["cost_partial_n"] is not None)


def test_the_totals_count_the_steps_before_a_build_run_and_needs_you_follows_the_status(
    api: httpx.Client, hub: Hub
) -> None:
    detail = parked(api, hub)
    totals = detail["totals"]

    steps = [step for workflow in detail["workflows"] for step in workflow["steps"]]
    assert totals["items_unit"] == "steps"
    assert totals["items_total"] == len(steps)
    assert totals["items_done"] == sum(1 for step in steps if step["status"] == "done")
    assert totals["needs_you"] == (1 if detail["status"] == "waiting for her" else 0)


# ── CAP-5: the initiative history read (ARCH-7) ─────────────────────────────────────────


def test_history_serves_every_gate_record_line_of_the_run_newest_first(
    api: httpx.Client, hub: Hub
) -> None:
    detail = parked(api, hub)
    initiative_id = str(detail["id"])
    run_id = spec_run_id(detail)

    page = history_page(api, initiative_id, limit="200")
    record = run_detail(api, run_id)["gate_record"]

    assert page["next_cursor"] is None
    assert page["total"] == len(page["items"]) == len(record)
    assert {item["id"] for item in page["items"]} == {line["id"] for line in record}
    keys = [order_key(item) for item in page["items"]]
    assert keys == sorted(keys, reverse=True)
    for item in page["items"]:
        assert set(item) == HISTORY_FIELDS
        assert item["run_id"] == run_id
        assert item["round"] == 1
        assert (item["workflow"], item["workflow_name"]) == (1, "spec")
    by_id = {line["id"]: line for line in record}
    for item in page["items"]:
        assert {key: item[key] for key in GATE_RECORD_FIELDS} == by_id[item["id"]]


def test_history_pages_through_next_cursor_to_the_same_lines(api: httpx.Client, hub: Hub) -> None:
    detail = parked(api, hub)
    initiative_id = str(detail["id"])
    whole = history_page(api, initiative_id, limit="200")
    assert whole["total"] >= LEAST_LINES, whole

    walked: list[dict[str, Any]] = []
    first = history_page(api, initiative_id, limit="1")
    assert first["total"] == whole["total"]
    assert first["next_cursor"] is not None
    page = first
    while True:
        assert len(page["items"]) <= 1
        walked.extend(page["items"])
        if page["next_cursor"] is None:
            break
        page = history_page(api, initiative_id, limit="1", cursor=page["next_cursor"])
        assert page["total"] == whole["total"]

    assert [item["id"] for item in walked] == [item["id"] for item in whole["items"]]


def test_history_refuses_a_bad_cursor_or_limit_and_an_unknown_initiative(
    api: httpx.Client, hub: Hub
) -> None:
    initiative_id = str(hub.new(f"Workspace {uuid4().hex[:8]}")["id"])

    for params in ({"cursor": "not-a-cursor!"}, {"limit": "0"}, {"limit": "201"}):
        refused = history(api, initiative_id, **params)
        assert refused.status_code == HTTP_UNPROCESSABLE, (params, refused.text)
        assert refused.headers["content-type"].startswith(PROBLEM_JSON)

    unknown = history(api, str(uuid4()))
    assert unknown.status_code == HTTP_NOT_FOUND, unknown.text
    assert unknown.headers["content-type"].startswith(PROBLEM_JSON)
