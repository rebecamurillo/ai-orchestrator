# fix: an AD-17 accept is Run-wide and permanent instead of scoped to its frame (#2)

## Defect

When the Operator answered a `protected_path` park with `continue` (or the senior accepted or
approved files), the accepted files were exempt from every later AD-17 check, in every row
of the Run. On a long hub Run the list grew to 17 paths. A later story removed assertions
from a test file accepted in an earlier story, and no `protected_path` park was raised. Spine
AD-17 says an accepted file is excluded "from every later check **in the same story frame**".

## Root cause

`backend-api/src/orchestrator/application/use_cases/signal_effects.py:156` (`_continue`)
appended the files to the flat `run.accepted_paths` and dropped the parked row's `frame`,
which was available there. `application/use_cases/apply_consult.py:116-117` (`_accept`) did
the same for the senior, and its docstring called this Run-wide on purpose. Storage
(`domain/entities/run.py:88`, `tuple[str, ...]`) could not hold a scope. Every check site
(`steps/agent_tail.py:274,277`, `steps/git_commit.py:132,167`, `steps/git_merge_edits.py:54`,
`steps/git_push.py:184`, `use_cases/conversation_close.py:33`) subtracted the whole list. A
file frozen again in a new story frame was therefore removed from the hits by an accept taken
in an earlier frame.

## Fix

- `Run.frame_accepts: dict[str, tuple[str, ...]]` stores each accept under the parked row's
  `frame`, or `""` for a row outside any loop. It is backed by a new JSONB column
  `run.frame_accepts`, default `{}` (migration `0052_run_frame_accepts`), and mapped in the
  model, the repository and `read_run_environment`.
- Both writers (`signal_effects._continue` and `apply_consult._accept`) add the files under
  the row's scope with `protected_paths.with_accepts`, without duplicates. Nothing new is
  appended to `run.accepted_paths`.
- One reader, `protected_paths.accepted_for(run_wide, frame_accepts, frame)`, returns the
  legacy list plus the accepts of exactly that scope. It is exposed as
  `RunEnvironment.accepted_for(frame)`. Every check site above passes `ctx.row.frame` (or
  `row.frame`). The trajectory's `protected_paths.accepted` is now the story frame's own list.
  An `epics[i]` row is its own scope.
- Accepts recorded before the fix stay in `run.accepted_paths` and are still read as Run-wide.
- The API field `accepted_paths` keeps its `list[str]` shape. It is the de-duplicated union
  (`protected_paths.all_accepted`), so `contracts/openapi.json` and the web-client do not
  change.
- Docstrings that described the Run-wide list are reworded.

## Tests

- Reproduction: `_bmad-output/issues/2/repro.sh` runs
  `backend-api/tests/unit/application/test_accept_scoped_to_frame.py`.
  - Before the fix, with production code and revised tests reverted to `162054f2`, it failed
    3 tests with 7 passed. The failing tests: an Operator accept in `stories[0]` does not
    exempt `stories[1]`; a root accept does not exempt a story-frame row; a senior accept in
    `stories[0]` does not exempt `stories[1]`. Each was failing because `agent_tail.protected`
    returned `None` instead of a `protected_path` park.
  - After the fix, 10 passed.
  - The guards pass both before and after: the same frame's commit-guard is still exempt
    after an Operator or senior accept, a later root row is exempt after a root accept, a
    pre-fix `accepted_paths` is Run-wide in three frames, and an unaccepted anchor parks.
- New unit module `backend-api/tests/unit/test_run_frame_accepts.py` covers the rule helpers,
  the environment, the column type and default, the round-trip, a NULL column, and the API
  union.
- Existing tests revised for the declared behaviour change. The declaration is issue #2,
  Operator triage 2026-12-25 and 2026-12-31: an accept holds for its frame, and pre-fix
  accepts stay Run-wide. In each revision, the assertion `accepted_paths == (…)` becomes
  `frame_accepts == {<parked row's frame>: (…)}` plus `accepted_paths == ()`.
  - `test_signal_run.py` (2 tests). The "added to earlier accepts" test now asserts that the
    legacy list is unchanged and that the new file is under the frame.
  - `test_accept_protected_path_signal.py` (3 tests and the module docstring).
  - `test_consult_review_apply.py` and `test_consult_approval_apply.py` (3 tests each and
    their docstrings). The two no-duplicate tests assert the legacy list, the frame list, and
    the `all_accepted` union, which equals the old combined tuple.
  - `test_consult_review_loop.py` (2 stored-list assertions). Its API-summary assertion is
    unchanged.
  - `test_consult_approval_loop.py` (1 assertion). Its loop helper also carries
    `frame_accepts`.
- End to end: new `backend-api/tests/e2e/test_accept_scope.py`. It uses a test-owned
  repository and the suite's own epic and story fixture templates, not a shipped template.
  Story 1 parks `protected_path` on an existing test file, and the Operator accepts it. Story
  2 parks again on the same file. The Run detail's `accepted_paths` still lists it.
- `make lint` and `make test` pass (backend 16295 passed, 2 skipped; web-client 4068;
  dashboard 929).

## Not verified

- `make e2e` as a whole, `make e2e-api`, `make e2e-ui` and `make durability` were not run in
  this review.
- The fix's author ran `tests/e2e/test_accept_scope.py` alone on a locally built disposable
  `aio-e2e` stack. It passed with the fix and failed before it. This review did not run it
  again.
- Migration `0052_run_frame_accepts` was not applied to a real PostgreSQL database in this
  review. The unit tests check the model's column type and default only.
- A known gap that is not fixed here and needs its own issue. On a story frame's first agent
  attempt, the frame's frozen test files are not yet in the agent tail's anchor set. On top of
  that, a commit-guard with nothing staged returns `no changes` before any check. So an agent
  that commits an edit to an existing test itself, on a frame's first attempt, is not parked.
