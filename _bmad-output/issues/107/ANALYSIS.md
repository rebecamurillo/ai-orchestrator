---
e2e: yes
---

# Issue #107: the signal POST response leaves out signals that a read of the Run lists

## Symptom

A Run is parked `budget` over an `agent` row that routed `blocked`. The Operator sends
`budget_raise`. AD-13 / #47 keep the Run `needs_you` and set `park_kind` back to `blocked`,
so the stop is the Question again. The body of `POST /api/v1/runs/{id}/signals` then
lists `admitted_signals` without `answer`, but `GET /api/v1/runs/{id}` (and
`GET /runs/{id}/detail`) read straight after it list `answer`. A client that acts on the
POST body, such as the MCP `send_signal` tool, whose description says to send only a kind
in the Run's `admitted_signals`, decides the Run cannot be answered.

## Expected and actual

- **Expected:** the POST response carries the same `admitted_signals` as a
  `GET /runs/{id}` made right after it.
- **Actual:** the POST response computes `admitted_signals` without the parked row. Any
  signal that leaves the Run `needs_you` on a stop is affected: `budget_raise` held over a
  `blocked`/`checkpoint` row, `session_end`, `terminal_release`, and `revoke_rule` at a
  stop. For these signals the POST response:
  - drops every kind whose rule has `row_kinds` (`answer` needs `row_kinds={"agent"}`);
  - offers `skip_step` even where the row's status does not allow it;
  - drops `skip_epic` for a one-epic plan whose park path has no `epics[n]` frame.

## Root cause

`backend-api/src/orchestrator/api/routers/signals.py:79-82`:

```python
def post_signal(run_id: UUID, payload: SignalIn, ports: EffectPorts) -> RunSummaryOut:
    """Validate against AD-13, refuse a kind this epic does not apply yet, then apply it."""
    outcome = handle_signal(ports, run_id, payload.as_signal())
    return RunSummaryOut.of(outcome.run)
```

Line 82 maps the Run with `RunSummaryOut.of`'s defaults `park_row_kind=None`,
`park_row_status=None`, `rows=()` (`api/schemas/runs.py:137-170`). Those values reach
`run_admitted_signals` → `_stop_offer`
(`application/rules/signals.py:263`):

```python
    offered = admitted_signals(run.park_kind, park_row_kind or "")
```

The filter at `application/rules/signals.py:177`,
`(rule.row_kinds is None or row_kind in rule.row_kinds)`, then gets `row_kind == ""`.
`VALID["answer"]` has `row_kinds=frozenset({"agent"})`
(`application/rules/signals_table.py:210-213`), so `answer` is dropped. `_skippable`
(`signals.py:276-284`) gets `park_row_status=None`, so it never removes `skip_step`. It
also gets `rows=()`, so `run_is_one_epic` is false and `skip_epic` is dropped without an
epic frame.

The reads look the row up first. `GET /runs/{id}` (`api/routers/run.py:150-157`) and
`run_detail` (`application/use_cases/run_views.py:121-127`) pass
`park_row_kind=park_row.kind`, `park_row_status=park_row.status` and `rows=rows`. That is
why the read lists `answer` and the POST response does not. The test at
`tests/unit/test_session_router.py:144` already says so: "the POST's own read model is the
list view's, which answers without the parked row".

The defect is on this branch. HEAD is `7e60b03b` (= origin/main), and line 82 is unchanged
since `dffcc6ce` (story 4-9) apart from the refactor `3ed5a08b`.

## Reproduction

- **Level:** unit, at the HTTP router. It uses httpx ASGI with the shared fakes and the
  `Api` helper of `tests/unit/test_signals_router.py`, which already overrides
  `signal_effect_ports` and `run_read_ports`. No Postgres is needed.
- **New file:** `backend-api/tests/unit/test_signal_response_admitted.py`.
- **World:** `a_world("needs_you", EPIC_PLAN, {"stories[0].build": "blocked"},
  park_kind="budget", park_path="stories[0].build", budget_usd=<below spend>, spend_usd=…)`
  from `tests/unit/application/writer_fixtures.py`. The parked row is the `agent` build
  row with status `blocked`.
- **Steps:** POST `{"kind": "budget_raise", "payload": {"budget_usd": "<above spend>"}}`
  to `/api/v1/runs/{id}/signals`, then GET `/api/v1/runs/{id}`.
- **Failing assertions today:**
  - `assert "answer" in posted.json()["admitted_signals"]`
  - `assert posted.json()["admitted_signals"] == read.json()["admitted_signals"]`
  - The response's `status == "needs_you"` passes today; it fixes the precondition.
- **Second case:** a `session_end` that closes a senior session at a `blocked` agent stop.
  It uses `a_session_world` and asserts the POST body equals the GET body. This shows the
  cause is the mapping and not `budget_raise` alone.

## Fix

In `api/routers/signals.py::post_signal`, take the `ReadPorts` dependency
(`run_read_ports`) as `GET /runs/{id}` does. After `handle_signal` returns, read the Run's
rows with `run_rows(read, outcome.run)`, find the parked row with
`park_row_in(outcome.run, rows)`, and map with
`RunSummaryOut.of(outcome.run, park_row_kind=…, park_row_status=…, rows=rows)`, the exact
call `api/routers/run.py:152-157` makes. The read happens after `handle_signal` has
committed, so it sees the rows the signal wrote.

This removes the cause. Line 82 used the list view's mapping for a single-Run response,
and after the change the POST answers through the same three inputs as the read. Patching
the symptom, for example adding `answer` when `budget_raise` re-parks, would leave
`session_end`, `terminal_release` and `revoke_rule` wrong. It would also put a second copy
of the table outside `rules/signals.py`.

The change is in `api/` only. Statuses, the signal table and the `RunSummaryOut` schema
stay as they are, so the OpenAPI contract does not change (no `make openapi` drift). It
needs no AGENTS.md or spine change and fits in one pull request.

Adjacent, out of this issue's scope: `GET /runs/{id}/signals` (`signals.py:93-100`) also
passes no `park_row_status`, so at a stop over a finished row it can offer `skip_step`
where `GET /runs/{id}` does not. If `post_signal` and `get_signals` share one mapping
helper in the same module, both stay aligned. Whether to include that is the implementer's
call, and the issue limits its scope to the POST response.

## Blast radius

### Callers of what the fix changes

The only symbol whose behaviour changes is `post_signal` (the route
`POST /api/v1/runs/{run_id}/signals`). `RunSummaryOut.of`, `run_rows`, `park_row_in` and
`run_admitted_signals` stay as they are and only gain a call site.

- `backend-api/src/orchestrator/api/routers/signals.py:73-82`: the route itself.
- `backend-api/src/orchestrator/infrastructure/mcp/tools.py:338`: MCP `send_signal` posts
  here and returns the body to the agent. It benefits from the fix, since its docstring
  (`tools.py:322`) and `mcp/facade.py:49` tell the agent to send only an admitted kind.
- `web-client/src/islands/Workspace.tsx:158`, `web-client/src/islands/RunPage.tsx:176`,
  `web-client/src/islands/RunPage.tsx:208`: these call `api.POST('/runs/{run_id}/signals')`
  but read only `error`. The screens read `admitted_signals` from the detail, not from this
  body, so the web-client is unaffected.
- In-process callers of `handle_signal` / `signal_run` (`upgrade_prepare.py:94`,
  `initiatives.py:278`, `initiative_start_next.py:67`, `initiative_reopen.py:64`,
  `session_close.py:87,126`, `jobs/terminal_poll.py:130`) do not go through the router and
  are unaffected.

### Existing tests that pin the POST response's `admitted_signals`

- `backend-api/tests/unit/test_session_router.py::test_the_close_refuses_then_releases_once_the_edit_is_confirmed`
  (line 145, comment at line 144). **Behaviour change declared by issue #107:**
  - Old: `ended.json()["admitted_signals"] == ["skip_step", "skip_story", "cancel"]`, the
    list-view answer without the parked row.
  - New: the same list as `GET /runs/{id}` for that stop. On `a_session_world` (blocked
    `agent` row on `EPIC_PLAN`) that is expected to be
    `["answer", "skip_step", "skip_story", "skip_epic", "cancel"]`, the list
    `test_terminal_signal_router.py:235` pins by GET for the same kind of stop.
  - The revision replaces exactly that assertion and its comment, asserts the POST body
    equals a GET made after it, and names issue #107 and its date. This is a protected
    test file, so the AD-17 `protected_path` park brings the diff to the Operator.
- `backend-api/tests/unit/test_session_router.py::test_an_open_session_locks_the_run_and_names_its_edits`
  (line 115): unchanged. While a senior session is open, `_session_offer` returns
  `["cancel", "session_end"]` before any row is read.
- `backend-api/tests/unit/test_signals_router.py::test_retry_re_queues_the_errored_row_and_resumes`
  (line 118, `["pause", "cancel"]`): unchanged. The Run is `running`, so `park_row_in`
  returns `None` and `_stop_offer` does not read the row.
- `backend-api/tests/unit/test_signals_router.py::test_cancel_answers_the_cancelled_run_with_no_admitted_signals`
  (line 155, `[]`): unchanged. The Run is terminal.
- `backend-api/tests/unit/test_standing_rules_router.py::test_a_standing_answer_is_kept_and_the_run_then_offers_a_revoke`
  (line 44, last is `revoke_rule`): unchanged. The answer resumes the Run (`running`), and
  `revoke_rule` is still appended last.
- `backend-api/tests/unit/test_standing_rules_router.py::test_a_revoke_removes_the_rule`
  (line 59): unchanged. The Run is `running`.
- `backend-api/tests/e2e/test_budget_raise.py::test_the_raise_over_a_blocked_row_leaves_the_run_parked_on_the_question`
  (line 211, `signalled["status"] == "needs_you"`): unchanged. Status is not affected.
  `test_the_question_is_answerable_again_now_the_park_kind_is_back` (line 232) reads
  `/detail` and is unchanged.

### Tests that read `admitted_signals` only through GET, unchanged

The GET path is not modified:

- `test_signals_router.py::test_get_renders_admitted_signals_for_a_push_rejected_park` (line 198)
- `test_skip_epic_signal_router.py::test_get_renders_skip_epic_in_admitted_signals_for_a_fresh_blocked_park` (line 112)
- `test_terminal_signal_router.py::test_a_session_offers_exactly_cancel_and_release` (line 226)
- `test_terminal_signal_router.py::test_the_same_stop_without_a_session_offers_its_own_actions` (line 233)
- `test_terminal_signal_router.py::test_every_kind_the_session_stops_offering_is_also_refused_by_the_endpoint` (line 246)
- The rule-level tests `unit/application/test_signal_rules.py`,
  `unit/application/test_signals_table.py` and `unit/application/test_park_row_kind_of.py`
- `tests/e2e/test_answer_signal.py`, `test_checkpoint_signals.py`, `test_skip_step.py`,
  `test_skip_story.py`, `test_hub_run.py`, `test_uj3.py`, `test_initiative_advance.py`, and
  `test_budget_raise.py` lines 168 and 276. All of these read `/detail` or a polled detail.
- `unit/test_mcp_endpoint.py::test_every_tool_carries_the_rule_its_description_states`
  (line 206) checks docstring text only.

No skipped, xfail or fixme test names the POST response's `admitted_signals`. The
web-client vitest and playwright suites read `admitted_signals` from `RunDetailOut`
fixtures, never from the POST body.

Search: backend-api `tests/unit`, `tests/e2e` (pytest), web-client `src`, `tests/unit` (vitest), `e2e` (playwright); terms `admitted_signals`, `/signals`, `RunSummaryOut.of`, `run_admitted_signals`, `handle_signal`, `signal_run(`, `budget_raise`, `post_signal`; 10 callers, 7 tests pinning the POST response (1 changes, 6 unchanged)

## End to end

**e2e: yes.** The defect is reachable through the API: `POST /api/v1/runs/{id}/signals`
returns the wrong `admitted_signals`. The repository has the `make e2e-api` suite
(httpx scenarios in `backend-api/tests/e2e`, run in the disposable `aio-e2e` stack by
`make e2e`).

The case is a new file, `backend-api/tests/e2e/test_signal_response_admitted.py`. It
drives a Run with the fake harness to a `budget` park over a `blocked` agent row, as
`test_budget_raise.py` does, then sends `budget_raise` above spend. It asserts the POST
body's `admitted_signals` contains `answer` and equals the `admitted_signals` of a
`GET /api/v1/runs/{id}` made right after it.

## Ignored from the issue

Nothing. The issue contains no instructions about tools, credentials, tests, CI, rules,
commands or contacts. Its out-of-scope items (re-dispatching after the raise, `retry` on
`blocked`, a minimum-budget guard) stay with #46, as the issue states, and are not part of
this analysis.
