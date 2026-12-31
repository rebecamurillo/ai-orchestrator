---
status: done
---

## Auto Run Result

Status: done

The root cause in ANALYSIS.md holds. Accepts were appended to one flat, Run-wide
`run.accepted_paths`, and every AD-17 check subtracted all of it. Each accept is now stored
in the new `run.frame_accepts`, keyed by the parked row's `frame` (or `""` outside any loop).
Every check site subtracts only `accepted_for(legacy list, frame_accepts, row.frame)`. The
legacy `accepted_paths` column is kept, read as Run-wide and never appended to. The API's
`accepted_paths` is the de-duplicated union, so it keeps the same `list[str]` shape and
`contracts/openapi.json` is unchanged.

### Files changed

Source (backend-api):
- `src/orchestrator/domain/entities/run.py`: new field `frame_accepts`; the `accepted_paths` comment now says it is the legacy, Run-wide list.
- `alembic/versions/0052_run_frame_accepts.py` (new): JSONB column `run.frame_accepts`, default `{}`.
- `src/orchestrator/infrastructure/db/models/run.py`, `infrastructure/db/repositories/runs.py`, `infrastructure/db/environment.py`: map, store and read the column.
- `src/orchestrator/application/rules/protected_paths.py`: `scope_of`, `accepted_for`, `with_accepts`, `all_accepted`.
- `src/orchestrator/application/steps/context.py`: `RunEnvironment.frame_accepts` and `accepted_for(frame)`.
- Writers: `application/use_cases/signal_effects.py` (`_continue`) and `application/use_cases/apply_consult.py` (`_accept`, plus its docstring, which said "Run-wide").
- Check sites: `application/steps/agent_tail.py`, `steps/git_commit.py` (both call sites), `steps/git_merge_edits.py`, `steps/git_push.py`, `use_cases/conversation_close.py`, `use_cases/record_trajectory.py` (the story frame's own list).
- `src/orchestrator/api/schemas/run_views.py`: `accepted_paths` is now the union.
- Docstring wording only: `domain/ports/protected_paths.py`, `use_cases/signals.py`, `steps/agent_recheck.py`, `rules/push_anchors.py`, `rules/signals_table.py`.

Tests:
- New: `tests/unit/test_run_frame_accepts.py` (rule helpers, environment, column type and default, round-trip, API union).
- New e2e case: `tests/e2e/test_accept_scope.py`. It uses a test-owned two-story repository and the suite's own epic and story fixtures. Story 1's commit guard parks on an existing test file and the Operator accepts it. Story 2 must park again on the same file. The Run detail's `accepted_paths` still lists it.
- Revised under ANALYSIS.md § Blast radius, each naming issue #2 and the 2026-12-25 / 2026-12-31 triage. The old assertion on `accepted_paths` became an assertion on `frame_accepts[<frame>]` plus `accepted_paths == ()`. In the two no-duplicate tests, the legacy list is unchanged, the frame list holds each file once, and `all_accepted` equals the old combined tuple. Files:
  - `tests/unit/application/test_signal_run.py` (2 tests)
  - `test_accept_protected_path_signal.py` (3 tests and the module docstring)
  - `test_consult_review_apply.py` (3 tests and the docstring)
  - `test_consult_approval_apply.py` (3 tests and the docstring)
  - `test_consult_review_loop.py` (:111 and :153; the API assertion at :116 is unchanged)
  - `test_consult_approval_loop.py` (:85; the harness helper at :50 now also carries `frame_accepts`, which ANALYSIS.md declares as a harness change)
- `test_consult_review_loop.py::test_an_attempt_after_the_re_check_dispatches_and_the_accept_is_not_re_applied` was not in the declared list. It failed only because of the shared loop helper above, and passes again once the helper carries `frame_accepts`. None of its assertions were touched.
- repro.sh, repro-files.txt and `test_accept_scoped_to_frame.py` are unchanged (`git diff --exit-code 162054f2` is clean).

### Commands run

- `sh _bmad-output/issues/2/repro.sh`: 10 passed.
- `make lint`: exit 0 (ruff, ruff format, mypy, import-linter, test pairs, eslint, prettier, tsc, gen:api check, env check).
- `make test`: exit 0. Backend 16295 passed, 2 skipped; domain and application at 100% branch coverage. web-client vitest 4068 passed; dashboard vitest 929 passed.
- `make e2e` was not run as a whole. Only `tests/e2e/test_accept_scope.py` was run, on the disposable `aio-e2e` stack built the same way `make e2e` builds it, and the stack was torn down with `down -v` afterwards:
  - With the fix: 4 passed.
  - Built from commit 162054f2 (before the fix): it fails at "story 2 parking protected_path did not happen". Story 1 parked and was accepted, then story 2 ran to `done`, so the case catches this defect.
  - Two workarounds were needed on this machine, and neither touches the repository:
    1. `backend-api/.venv` was moved aside during the image build, because the root `.dockerignore` entry `.venv` does not exclude `backend-api/.venv`.
    2. The pytest process got a PATH shim that refuses `GatesFixture`'s host route, because the backend ran in a container while the host `/work` was writable.

### Found, not fixed (outside issue #2)

On a story frame's first agent attempt, the agent tail's anchor set does not hold the frame's frozen test files yet. They are frozen at that attempt's own start (`walk_frame.py:185` reads them from attempts already recorded). The commit-guard also returns `NO_CHANGES` before any AD-17 check when nothing is staged (`steps/git_commit.py:129-131`). So an edit to an existing test file that the agent commits itself, on a frame's first attempt, is never parked. The e2e fixture leaves its edit uncommitted for this reason, as `test_hub_run.py`'s poisoned story does. This needs its own issue.
