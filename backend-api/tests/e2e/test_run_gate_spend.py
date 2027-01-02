"""Every Run read carries `gate_spend_usd`, the figure the budget check compares (issue #41,
2027-01-01; REQUIREMENTS R-1 to R-5).

What only the running stack settles is that the figure a client reads is the one the budget
park itself names: the alert's `budget $X / $Y` is written by `rules/budget.py` from the same
figure, so each read below is held to that reason, not to a value the test computes.

Two Runs on the gates fixture and the scripted `fake` harness, no new scenario file:

- one created with `$0.015`, parked `budget` after story 1's first `$0.02` dispatch, as in
  `test_budget_raise.py`;
- one created with half a cent, parked `budget` before any dispatch (issue #97), so it has no
  attempt and no spend, as in `test_budget_spent_dispatches_nothing.py`.

What this suite cannot reach: AC-1's divergence between the two figures needs an attempt
whose settled gateway cost is under its harness figure, and the e2e stack settles no gateway
spend for the fake harness. That case is pinned in
`tests/unit/test_run_gate_spend_router.py`. AC-7 (web-client tsc and vitest) is a unit gate.

Needs `ORCH_TEST_MODE=1` on the stack (`docker-compose.e2e.yml` sets it, `make e2e` uses it).
The first Run is cancelled before the second starts, and the second at the end, so the module
holds one global slot at a time and leaves none held (AD-12).
"""

from __future__ import annotations

import os
import re
from collections.abc import Iterator
from decimal import Decimal
from typing import Any
from uuid import uuid4

import httpx
import pytest

from orchestrator.infrastructure.settings import Settings
from tests.e2e.helpers.gates_fixture import GatesFixture
from tests.e2e.helpers.templates import save_epic_pair
from tests.e2e.test_answer_signal import detail_of, poll_until
from tests.e2e.test_run_creation import PROJECTS, RUNS, clone_check, create_project

HTTP_OK = 200
HTTP_CREATED = 201
TIMEOUT_SECONDS = 10.0

SPEC_FOLDER = "specs/gates"
QUALITY_GATE = "sh check.sh"
DECLARED_BRANCH = "epics/gates-gate-spend"

#: At least one cent, so the first dispatch runs, and under its `$0.02`, so the Run parks
#: `budget` with a spend on it (the same budget `test_budget_raise.py` starts from).
OVER_BUDGET = "0.015"
#: Over zero, so `POST /runs` accepts it, and under a cent, so nothing is dispatched.
SUB_CENT_BUDGET = "0.005"
#: Clears the spend after the first dispatch, so the raise is admitted; the park goes back to
#: the row's own `blocked` and the Run stays `needs_you`.
RAISED_BUDGET = "0.03"

#: `MoneyStr`'s rendering: a decimal string with six places.
MONEY = re.compile(r"^\d+\.\d{6}$")
ZERO = "0.000000"


@pytest.fixture(scope="module")
def settings(stack: str) -> Settings:
    return Settings()


@pytest.fixture(scope="module")
def api(stack: str, bearer: dict[str, str]) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=TIMEOUT_SECONDS) as client:
        yield client


@pytest.fixture(scope="module")
def gates(settings: Settings) -> GatesFixture:
    value = os.environ.get("BMAD_VERSION")
    if not value:
        pytest.fail(
            "BMAD_VERSION is not set: the gates fixture's `_bmad/` manifest has to state the "
            "version this instance pins (`make e2e` exports it from .env.e2e)"
        )
    return GatesFixture(settings.work_dir, value)


@pytest.fixture(scope="module")
def test_mode(api: httpx.Client) -> None:
    response = api.get("/api/v1/harnesses")
    assert response.status_code == HTTP_OK, response.text
    rows = {item["name"]: item for item in response.json()["items"]}
    assert "fake" in rows, (
        "the `fake` harness is not seeded: this gate needs ORCH_TEST_MODE=1 on the stack "
        "(docker-compose.e2e.yml sets it; `make e2e` is the target that uses it)"
    )
    assert rows["fake"]["enabled"] is True, rows["fake"]


def start_run(
    api: httpx.Client, gates: GatesFixture, budget_usd: str, extra: dict[str, Any]
) -> tuple[str, str, dict[str, Any]]:
    """A Project, a cloned gates Repository and a Run on them: `(project, run id, body)`."""
    project_id = create_project(api)
    created = api.post(
        f"{PROJECTS}/{project_id}/repositories",
        json={
            "url": gates.make(),
            "default_branch": "main",
            "quality_gate_command": QUALITY_GATE,
            "unit_test_command": QUALITY_GATE,
        },
    )
    assert created.status_code == HTTP_CREATED, created.text
    repository_id = str(created.json()["id"])
    clone_check(api, repository_id)

    template_name, _ = save_epic_pair(api, f"e2e-gate-spend-{uuid4().hex[:8]}")

    started = api.post(
        RUNS,
        json={
            "template_name": template_name,
            "template_version": 1,
            "project_id": project_id,
            "repository_id": repository_id,
            "base_branch": "main",
            "budget_usd": budget_usd,
            "harness": "fake",
            "inputs": {"spec_folder": SPEC_FOLDER, "branch": f"{DECLARED_BRANCH}-{uuid4().hex}"},
            **extra,
        },
    )
    assert started.status_code == HTTP_CREATED, started.text
    body = dict(started.json())
    return project_id, str(body["run"]["id"]), body


def wait_for_budget_park(api: httpx.Client, run_id: str) -> dict[str, Any]:
    return poll_until(
        api,
        run_id,
        lambda detail: (detail["alert"] or {}).get("park_kind") == "budget",
        "the Run parking on its budget",
    )


def reads_of(api: httpx.Client, project_id: str, run_id: str) -> dict[str, dict[str, Any]]:
    """The Run as each read that carries `spend_usd` answers it, taken back to back."""
    one = api.get(f"{RUNS}/{run_id}")
    assert one.status_code == HTTP_OK, one.text
    listed = api.get(RUNS, params={"project_id": project_id})
    assert listed.status_code == HTTP_OK, listed.text
    item = next(entry for entry in listed.json()["items"] if entry["id"] == run_id)
    signals = api.get(f"{RUNS}/{run_id}/signals")
    assert signals.status_code == HTTP_OK, signals.text
    return {
        "run": dict(one.json()),
        "list": dict(item),
        "detail": detail_of(api, run_id)["run"],
        "signals": dict(signals.json()),
    }


def reason_figure(reason: str) -> Decimal:
    """The spend the budget alert names: `budget $X / $Y` → `X`."""
    match = re.match(r"^budget \$(\d+\.\d{2}) / \$", reason)
    assert match, f"the budget alert does not read `budget $X / $Y`: {reason!r}"
    return Decimal(match.group(1))


@pytest.fixture(scope="module")
def over_budget(api: httpx.Client, gates: GatesFixture, test_mode: None) -> dict[str, Any]:
    """A Run parked `budget` after one dispatch: every read of it at the park, then the
    answer to a `budget_raise`.

    The Run is cancelled, and seen cancelled, before this fixture yields. A parked Run holds
    one of `MAX_ACTIVE_RUNS`'s slots (AD-12), and `spent_nothing` starts a second Run: held
    together they left the second one queued in CI, so this module holds one slot at a time.
    """
    project_id, run_id, _ = start_run(api, gates, OVER_BUDGET, {})
    try:
        detail = wait_for_budget_park(api, run_id)
        reads = reads_of(api, project_id, run_id)
        raised = api.post(
            f"{RUNS}/{run_id}/signals",
            json={"kind": "budget_raise", "payload": {"budget_usd": RAISED_BUDGET}},
        )
    finally:
        api.post(f"{RUNS}/{run_id}/signals", json={"kind": "cancel"})
    poll_until(
        api,
        run_id,
        lambda detail: detail["run"]["status"] == "cancelled",
        "the cancelled Run giving its slot back",
    )
    return {
        "id": run_id,
        "reason": detail["alert"]["reason"],
        "reads": reads,
        "raised": raised,
    }


@pytest.fixture(scope="module")
def spent_nothing(
    api: httpx.Client, gates: GatesFixture, test_mode: None, over_budget: dict[str, Any]
) -> Iterator[dict[str, Any]]:
    """A Run parked `budget` before any dispatch. Its body also sends `gate_spend_usd`,
    which no request schema declares (R-3). It asks for `over_budget` only so that Run is
    cancelled before this one starts."""
    project_id, run_id, created = start_run(api, gates, SUB_CENT_BUDGET, {"gate_spend_usd": "99"})
    try:
        wait_for_budget_park(api, run_id)
        yield {
            "id": run_id,
            "created": created["run"],
            "reads": reads_of(api, project_id, run_id),
        }
    finally:
        api.post(f"{RUNS}/{run_id}/signals", json={"kind": "cancel"})


def test_ac1_the_single_run_read_carries_the_figure_the_budget_park_names(
    over_budget: dict[str, Any],
) -> None:
    """AC-1 (R-1, R-4), as far as the stack reaches: `GET /runs/{id}` answers
    `gate_spend_usd` in the money format, equal to the spend the budget alert names."""
    run = over_budget["reads"]["run"]

    assert MONEY.match(run["gate_spend_usd"]), run
    assert MONEY.match(run["spend_usd"]), run
    assert Decimal(run["gate_spend_usd"]) > 0
    assert round(Decimal(run["gate_spend_usd"]), 2) == reason_figure(over_budget["reason"])


def test_ac2_the_list_item_and_the_detail_run_carry_the_same_figure(
    over_budget: dict[str, Any],
) -> None:
    """AC-2 (R-1): `GET /runs` and `GET /runs/{id}/detail`'s `run` answer the same value."""
    reads = over_budget["reads"]
    figure = reads["run"]["gate_spend_usd"]

    assert reads["list"]["gate_spend_usd"] == figure
    assert reads["detail"]["gate_spend_usd"] == figure


def test_ac3_the_signals_read_of_a_budget_park_carries_the_figure_in_the_reason(
    over_budget: dict[str, Any],
) -> None:
    """AC-3 (R-1): `GET /runs/{id}/signals` on the budget park answers the alert's figure."""
    signals = over_budget["reads"]["signals"]

    assert "budget_raise" in signals["admitted_signals"]
    assert signals["gate_spend_usd"] == over_budget["reads"]["run"]["gate_spend_usd"]
    assert round(Decimal(signals["gate_spend_usd"]), 2) == reason_figure(over_budget["reason"])


def test_ac3_the_budget_raise_response_carries_the_figure_in_the_reason(
    over_budget: dict[str, Any],
) -> None:
    """AC-3 (R-1): the Run a `POST /runs/{id}/signals` returns carries it too. The raise
    changes the budget, not the spend, so the figure is still the one the park named. The
    fixture sent the raise, while the Run was still parked."""
    response = over_budget["raised"]
    assert response.status_code == HTTP_OK, response.text
    body = response.json()

    assert Decimal(body["budget_usd"]) == Decimal(RAISED_BUDGET)
    assert body["gate_spend_usd"] == over_budget["reads"]["run"]["gate_spend_usd"]
    assert round(Decimal(body["gate_spend_usd"]), 2) == reason_figure(over_budget["reason"])


def test_ac4_a_run_with_no_attempt_reads_both_figures_as_the_same_zero(
    spent_nothing: dict[str, Any],
) -> None:
    """AC-4 (R-2): no spend reads `spend_usd` and `gate_spend_usd` as identical zero strings,
    on the Run `POST /runs` returns and on every read."""
    created = spent_nothing["created"]
    assert created["spend_usd"] == created["gate_spend_usd"] == ZERO

    for name, read in spent_nothing["reads"].items():
        assert read["spend_usd"] == read["gate_spend_usd"] == ZERO, (name, read)


def test_ac5_no_request_body_sets_the_figure(
    api: httpx.Client, spent_nothing: dict[str, Any]
) -> None:
    """AC-5 (R-3), over the wire: `gate_spend_usd` sent to `POST /runs` (the fixture) and to
    `PATCH /runs/{id}` is ignored, and the Run still reads zero."""
    response = api.patch(
        f"{RUNS}/{spent_nothing['id']}",
        json={"label": "gate spend e2e", "gate_spend_usd": "99"},
    )
    assert response.status_code == HTTP_OK, response.text

    assert response.json()["gate_spend_usd"] == ZERO
    reread = api.get(f"{RUNS}/{spent_nothing['id']}")
    assert reread.status_code == HTTP_OK, reread.text
    assert reread.json()["gate_spend_usd"] == ZERO


def test_ac6_the_served_contract_declares_the_figure_as_an_optional_string(
    stack: str,
) -> None:
    """AC-6 (R-5): the `/openapi.json` a client generates from lists `gate_spend_usd` as a
    string property of `RunSummaryOut`, with no default and not required."""
    response = httpx.get(f"{stack}/openapi.json", timeout=TIMEOUT_SECONDS)
    assert response.status_code == HTTP_OK, response.text
    schema = response.json()["components"]["schemas"]["RunSummaryOut"]

    prop = schema["properties"]["gate_spend_usd"]
    assert prop["type"] == "string"
    assert "default" not in prop
    assert "gate_spend_usd" not in schema.get("required", [])
