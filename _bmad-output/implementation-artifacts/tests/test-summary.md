# Test Automation Summary — orchestrator-ui-rebuild / epic-3-initiative-workspace

Generated: 2026-12-15. Dispatched with an empty story id, so this covers the whole epic.
Spec: `initiatives/orchestrator-ui-rebuild/epic-3-initiative-workspace/SPEC.md` (relative to the hub).
Stories: 1, 5, 2, 3, 4 (through commit `33e6e731`).
Previous summary (orchestrator-ui-rebuild / epic-2-run-page): in git history.

Frameworks: pytest + httpx against the running stack (`backend-api/tests/e2e`, the `make e2e-api`
gate) and Playwright (`web-client/tests/e2e`, the `make e2e-ui` gate).

The web-client stories already landed the e2e specs their criteria name (`workspace`,
`workspace-address`, `workspace-history`, `workspace-turn`, and the revised `initiative-page*`).
The two back-end stories (ARCH-1 and ARCH-7) landed only unit and router tests over fakes, so no
scenario ran the new fields or the new route against a real stack. That is the gap this run fills.
No existing test file was touched, and no shipped template is read: the hub package is the
fixture `test_initiatives.py` writes (hard rule 6).

## Generated Tests

### API tests — `backend-api/tests/e2e/test_initiative_workspace_reads.py` (6 tests)

A real initiative, walked by the real engine to its first conversation stop on the `fake` harness:

- [x] `test_the_initiative_read_serves_each_runs_workflow_duration_and_gateway_cost` (CAP-1):
  `runs[].workflow` is the shown number (1) while `position` stays the raw index (0);
  `wall_clock_seconds` is an integer ≥ 0; `cost_usd` / `cost_partial_n` / `cost_partial_m` equal
  the run-scope `cost.gateway` value `GET /runs/{id}/metrics` serves (null when it holds no figure).
- [x] `test_the_totals_add_up_the_runs_one_entry_per_shown_workflow` (CAP-1): `totals.cost_usd`
  is the Decimal sum of the run figures, null when none; the unrecorded and partial counts match
  the runs; `by_workflow` has one entry per `workflows[]` position, in order, each summing the
  runs whose `workflow` equals it.
- [x] `test_the_totals_count_the_steps_before_a_build_run_and_needs_you_follows_the_status` (CAP-1):
  with no build run, `items_unit` is `steps` over `workflows[].steps`; `needs_you` is 1 exactly
  when the status is `waiting for her`.
- [x] `test_history_serves_every_gate_record_line_of_the_run_newest_first` (CAP-5): `total` and
  the items equal the run detail's `gate_record[]` line for line (every `GateRecordOut` field
  identical, no `payload`); ordered `(at, id)` descending; `run_id`, `round` 1, `workflow` 1,
  `workflow_name` `spec`.
- [x] `test_history_pages_through_next_cursor_to_the_same_lines` (CAP-5): `limit=1` paged through
  `next_cursor` returns the same ids in the same order as one `limit=200` page, `total` constant on
  every page, `next_cursor` null on the last.
- [x] `test_history_refuses_a_bad_cursor_or_limit_and_an_unknown_initiative` (CAP-5): a malformed
  cursor, `limit` 0 and `limit` 201 answer 422; an unknown initiative 404; all problem+json.

### E2E tests (UI) — existing, verified green, none added

`workspace.spec.ts` (run body and shared pane state, Open run page ↗, 390 px), `workspace-turn.spec.ts`
(spec turn answered in Now), `workspace-address.spec.ts` (totals, `?workflow=n`),
`workspace-history.spec.ts`, `initiative-page.spec.ts`, `initiative-page-flows.spec.ts`.

## Runs

- API: the disposable `aio-e2e` stack (`make e2e`'s compose project, own volumes and ports,
  torn down afterwards), new file plus the initiative-scoped schemathesis cases:
  **6 passed, 1 deselected** in 33 s. The full `make e2e` suite was not run.
- UI: `pnpm build`, then Playwright on ports 4391/8798 over `tests/e2e/workspace*` and
  `tests/e2e/initiative-page*`: **25 passed** in 6 s.
- `ruff check` and `ruff format --check` clean on the new file.

## Coverage (epic 3 capabilities, at e2e level)

- API: 2/2 back-end additions now covered on a real stack (ARCH-1 initiative read fields and
  totals; ARCH-7 history read with paging and refusals).
- UI: 3/3 web-client capabilities covered by existing specs (CAP-2 frame and totals, CAP-3 map
  and history, CAP-4 run body, Now and phone fold).

Not reachable with the `fake` harness on a fresh stack, so left to the unit suite: a partial
gateway figure, a run shown as a step under the preceding workflow, a second round, and the
`stories` unit of `items_done`/`items_total`.

## Next Steps

- Run the whole `make e2e` gate in CI.
