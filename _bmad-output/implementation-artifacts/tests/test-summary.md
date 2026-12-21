# Test Automation Summary — orchestrator-garden-dashboard / garden-1-instance-read

Generated: 2026-12-21. The story id was empty, so this covers the whole epic.
Spec: `initiatives/orchestrator-garden-dashboard/garden-1-instance-read/SPEC.md` (relative to the hub).
Stories: 1.1, 1.2, 1.3 (through commit `461e378a`).
Previous summary (orchestrator-ui-rebuild / epic-5-run-metrics-page): in git history (`9eca9248`).

Framework: pytest + httpx (`backend-api/tests/e2e`, the `make e2e-api` gate), run against the
disposable `aio-e2e` stack. The epic is back end and docs only, so there are no browser tests.

What the stories had already landed: unit tests for every acceptance criterion
(`test_read_token.py`, `test_overview_use_case.py`, `test_overview_router.py`,
`test_guide_several_instances.py`), and one e2e scenario,
`tests/e2e/test_overview.py::test_counts_and_cost_from_the_database` (epic counts and the cost,
on Postgres). The rest of the overview payload had been tested only over the shared fakes. This
run tests it on the real database through the real app.

No existing test file was touched and no shipped template is read (hard rules 1 and 6). Each
test seeds its own Project, Repository, initiatives and Runs. Seeded Runs carry no engine
reference, and each test sets its open Runs to `done` before it returns.

## Generated Tests

### API tests — `backend-api/tests/e2e/test_overview_reads.py` (3 tests)

- [x] `test_overview_refuses_a_missing_or_wrong_bearer` (CAP-1): `GET /api/v1/overview` with
  no bearer, or with a random one, gets a 401 `application/problem+json`. Both bodies are
  byte-identical.
- [x] `test_open_runs_steps_and_park_from_the_database` (CAP-2, A-3, A-4):
  - **Running Run:** a done Run is not listed. The running Run lists only its `running` row,
    with label, kind, story id and a null `story_title` (no worktree). `model` and
    `started_at` come from the open attempt (n=2), not the ended attempt (n=1). The
    operator's label is served and `park` is null.
  - **`needs_you` Run:** `steps: []`. Its label falls back to `base_branch`. `park.since` is
    the newest gate record of its `park_kind`: a newer record with a different event and an
    older one of the same kind are both ignored. `park` also carries the step label of
    `park_path` and the reason.
  - **`dependency` park with no path and a blank reason:** `step_path`, `step_label`, `since`
    and `reason` are all null.
- [x] `test_cancelled_initiatives_are_left_out` (A-1): an initiative with a stored
  `cancelled_at` is left out. The kept one is served with exactly `{id, project_id, name,
  slug, created_at, epics}`: no `status` field, and `epics: []` when it has no build Run.

## Coverage (epic acceptance criteria at e2e level)

- `GET /api/v1/overview` fields: 6 of 6 top-level fields; `runs[]`, `steps[]` and `park` on
  Postgres. The counts and cost come from the existing `test_overview.py`.
- Read token (CAP-1): the 401 path is covered. The 200 and 403 paths with a real read token are
  **not** covered at e2e level. The e2e stack's `.env.e2e` leaves `ORCHESTRATOR_READ_TOKEN`
  blank. Setting it would mean changing `scripts/generate-env.sh` or
  `docker-compose.e2e.yml`, which is infrastructure and outside a test-only change. These paths
  stay covered in-process on the real app by `tests/unit/test_read_token.py`.
- Spec titles from a workspace (AC 7, 19, 20): unit level only, because an e2e test would need a
  real worktree that only a full Run creates.
- Guide page (CAP-3): unit and lint level; it has no API surface.

## Run results

- New file plus `test_overview.py` plus `test_schemathesis.py` on a fresh `aio-e2e` stack:
  all passed (96 schemathesis subtests).
- `make lint`: passed.
- Full e2e-api suite on this machine: 376 passed, 23 failed, 175 errors. None of them are in
  the overview tests. Every one fails because the backend container cannot see the fixture git
  repositories the runner creates under `/work/e2e-fixtures/…`
  (`fatal: '/work/e2e-fixtures/<id>.git' does not appear to be a git repository`). The test
  process ran on the host shell here, not where the gate normally runs. This is an environment
  limitation, not a regression.
- Local build note: `.dockerignore` lists `.venv`, which matches only a `.venv` at the root of
  the build context, not `backend-api/.venv`. On a checkout with a host `backend-api/.venv`,
  the image copies it over its own environment and the backend exits 127 (`alembic: cannot
  execute`). The run here worked around it by moving the venv aside for the build only. The
  repository was not changed.

## Next Steps

- Consider giving the e2e stack a generated `ORCHESTRATOR_READ_TOKEN` so the read token's
  200/403 behaviour can be proven over HTTP (an infrastructure change for the Operator to
  decide).
- Consider adding `backend-api/.venv` to `.dockerignore`.
- Run `make e2e` where the fixture path is shared with the backend (CI or the usual gate host).
