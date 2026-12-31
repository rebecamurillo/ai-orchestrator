---
e2e: no
---

# Issue #108 — git.worktree, git.sync, git.push and git.merge do not say "timed out"

## Symptom

When git runs past the adapter's limit (`SubprocessGit._timeout`, `TIMEOUT_SECONDS = 120`,
`backend-api/src/orchestrator/infrastructure/git/subprocess_git.py:55`), the adapter kills the
command and raises a `GitError` with `timeout_seconds` set
(`subprocess_git.py:351-359`). `git.submodule` reads that field and parks with
`submodule update timed out after 120 s` (`application/steps/git_submodule.py:112-113,150-151,173-174`,
pinned by `tests/unit/test_git_submodule_timeout.py`). The four other git kinds ignore it and park with
their generic sentence: a stalled clone reads `base clone failed`, a stalled fetch in `git.sync`
reads `sync: branch diverged`, a stalled push reads `push rejected`, a stalled merge reads
`merge conflict: {from} into {branch}`. The Operator reads a configuration fault, a diverged branch
or a conflict where git was only slow.

The step log is already right for every kind: all four run through `step_log.logged`, whose
`GitRecorder` (`application/steps/step_log.py:44-48`) writes `$ <command>`, `error · exit -1` and every
line of `error.output`, whose first line the adapter makes `timeout after {seconds} s`
(`subprocess_git.py:155-158`). What is missing is the stop reason (`StepResult.reason` and
`Park.reason`, the same string).

## Expected and actual

| Kind, git call | Actual reason on a timeout | Expected (as `git.submodule`) |
| --- | --- | --- |
| `git.worktree`, `clone_base` / `fetch_base` | `base clone failed` | `base clone timed out after {seconds} s` |
| `git.worktree`, `branch_exists` / `worktree_add` / `status` | `worktree open failed` | `worktree open timed out after {seconds} s` |
| `git.sync`, `sync` | `sync: branch diverged` | `sync timed out after {seconds} s` |
| `git.push`, `sync` on a `retry` signal | `sync: branch diverged` | `sync timed out after {seconds} s` (the sync kind's sentence, as `DIVERGED` is shared today) |
| `git.push`, `push` (root and `workdir`) | `push rejected` / `push rejected: …` | `push timed out after {seconds} s` |
| `git.push`, `sync` inside the declared `retry.max` loop | `sync before retry failed` | `sync before retry timed out after {seconds} s` |
| `git.merge`, `merge` | `merge conflict: {from} into {branch}` | `merge timed out after {seconds} s: {from} into {branch}` |

Park kinds stay as they are (issue scope: kind, retry and limit belong to #50; AD-13 owns kinds).
A non-timeout `GitError` keeps its current sentence.

## Root cause

Each `except GitError` handler of the four kinds maps every `GitError` to one fixed sentence and
never reads `error.timeout_seconds`, the field the port defines for exactly this distinction
(`backend-api/src/orchestrator/domain/ports/git.py:90`, `timeout_seconds: int | None = None`).

- `backend-api/src/orchestrator/application/steps/git_worktree.py:192-193`
  ```python
  except GitError as error:
      return _git_failed(ctx, BASE_CLONE_FAILED, error.output)
  ```
- `backend-api/src/orchestrator/application/steps/git_worktree.py:228-229`
  ```python
  except GitError as error:
      return _git_failed(ctx, WORKTREE_OPEN_FAILED, error.output)
  ```
- `backend-api/src/orchestrator/application/steps/git_sync.py:75-82`
  ```python
  except GitError as error:
      return StepResult(
          status="error", gate=ctx.row.gate, output_ref=error.output,
          reason=DIVERGED,
          park=Park(kind="push_rejected", reason=DIVERGED, path=ctx.row.path),
      )
  ```
- `backend-api/src/orchestrator/application/steps/git_push.py:121-122`
  (`return _park(ctx, DIVERGED, output=error.output)`), `:154-156`
  (`return _park(ctx, rejected(error.output), output=error.output)`), `:160-161`
  (`return _park(ctx, SYNC_FAILED, output=failure.output)`), `:219-220`
  (`return _park(ctx, rejected(error.output), output=error.output)`).
- `backend-api/src/orchestrator/application/steps/git_merge.py:113-114`
  ```python
  except GitError as error:
      return _conflict(ctx, source, recorded.branch, error.output)
  ```

A timed-out `GitError` therefore takes the same branch as a refusal, and the reason is the
refusal's sentence. Commit `47c197c4` (`fix(git): abort stalled transfers, stop timed-out git as a
group, name the timeout`) added `timeout_seconds` and the `git.submodule` branch only; `git log -S
"timed out after"` on origin/main finds no later change to the other four kinds, so the defect is
present on this branch.

## Reproduction

Level: unit (application executors with `tests/unit/fakes/git.py::FakeGit` and
`tests/unit/step_fixtures.py`), no Postgres, no network — the same level and shape as
`tests/unit/test_git_submodule_timeout.py`.

New file: `backend-api/tests/unit/test_git_kinds_timeout.py` (a new file, so no protected test is
touched). A helper builds `GitError(command=…, exit_code=-1, output="timeout after 120 s\n…")` with
`error.timeout_seconds = 120`, queued on the relevant `FakeGit` method. One test per handler:

- `git.worktree`, `clone_base` raising → `assert result.reason == "base clone timed out after 120 s"` (today: `"base clone failed"`); same for `fetch_base`; `worktree_add` raising → `"worktree open timed out after 120 s"` (today `"worktree open failed"`).
- `git.sync`, `sync` raising → `assert result.reason == "sync timed out after 120 s"` (today `"sync: branch diverged"`).
- `git.push`: `push` raising on a first attempt → `"push timed out after 120 s"` (today `"push rejected"`); on a `retry` signal with `sync` raising → `"sync timed out after 120 s"`; with `retry: {max: 1}`, `push` rejected then `sync` timing out → `"sync before retry timed out after 120 s"`; a `workdir` row whose `push` times out → `"push timed out after 120 s"`.
- `git.merge`, `merge` raising → `"merge timed out after 120 s: {from} into {branch}"` (today `"merge conflict: …"`).

Each also asserts `result.park.reason == result.reason`, the unchanged park kind
(`misconfigured`, `push_rejected`, `push_rejected`, `merge_conflict`), `result.output_ref` equal to
the timeout output, and that the step log lines contain `  timeout after 120 s` (already true; it
guards the "step log" half of the expectation). The first assertion of each fails today.

## Fix

In each of the four modules, add the timed-out sentence(s) beside the existing constants (as
`git_submodule.py:109-113` does) and, in each `except GitError` above, choose the timed-out sentence
when `error.timeout_seconds is not None`, else keep today's:

- `git_worktree.py`: `BASE_CLONE_TIMED_OUT = "base clone timed out after {seconds} s"`,
  `WORKTREE_OPEN_TIMED_OUT = "worktree open timed out after {seconds} s"`; pass the error (or the
  chosen reason) to `_git_failed` at lines 193 and 229.
- `git_sync.py`: `TIMED_OUT = "sync timed out after {seconds} s"` at line 75-82.
- `git_push.py`: import the sync kind's `TIMED_OUT` for line 122 (as it imports `DIVERGED`);
  `PUSH_TIMED_OUT = "push timed out after {seconds} s"` for lines 156 and 220 (instead of
  `rejected(...)`); `SYNC_TIMED_OUT = "sync before retry timed out after {seconds} s"` for line 161.
- `git_merge.py`: `TIMED_OUT = "merge timed out after {seconds} s: {from} into {branch}"`; at line
  114 park with it (same `merge_conflict` kind, same `output_ref`) instead of `_conflict`'s sentence.

This removes the cause rather than the symptom: the executors now read the one field the `Git`
port provides to tell a timeout from a refusal, the same decision `git.submodule` makes. Park kinds,
the push `retry.max` loop (a timed-out push still consumes a declared retry, as today), the adapter
limit and `git.worktree`'s non-stopping `_catch_up` (`done` with `LEFT_AS_IS`, not a stop) are
unchanged, per the issue's scope. Only `application/` changes; no port, adapter, API schema,
contract, template, AGENTS.md or spine change. Every new branch is covered by the new tests, which
keeps `orchestrator.application` at 100 % branch coverage. One reviewable pull request.

## Blast radius

Callers of what the fix changes (all private to their module or a constant; the fix adds
constants and a branch, renames nothing):

- `_git_failed` — `backend-api/src/orchestrator/application/steps/git_worktree.py:193`, `:229` (definition `:261`).
- `BASE_CLONE_FAILED` — `git_worktree.py:193`; `WORKTREE_OPEN_FAILED` — `git_worktree.py:229`.
- `DIVERGED` — `git_sync.py:80`, `:81`; `git_push.py:59` (import), `:122`.
- `git_push._park` — `git_push.py:117`, `:122`, `:156`, `:161`, `:216`, `:220`.
- `git_push.rejected` — `git_push.py:156`, `:220` (and its own tests).
- `SYNC_FAILED` — `git_push.py:161`.
- `git_merge._conflict` — `git_merge.py:114`, `:143`; `CONFLICT` — `git_merge.py:128`.
- Consumers of the reason text: none parse it. `web-client/src/lib/initiative/stops.ts:118` builds
  its own `merge conflict · …` banner from `park_kind`/`conflict_files`, not from the reason;
  `application/rules/session.py:141-147` and `use_cases/initiative_step_parts.py:82` key on
  `park_kind == "merge_conflict"`, which is unchanged.

Existing tests that pin the behaviour around the changed handlers (all raise a `GitError` without
`timeout_seconds`, so every one takes the unchanged branch):

- `tests/unit/test_git_worktree_executor.py` — `test_a_failed_clone_parks_misconfigured_with_gits_output_instead_of_raising`, `test_a_failed_fetch_parks_misconfigured_with_gits_output_instead_of_raising`, `test_a_failed_worktree_add_parks_misconfigured_with_gits_output_instead_of_raising`, `test_a_failed_dirty_check_parks_misconfigured_with_gits_output_instead_of_raising`: unchanged — non-timeout errors keep `BASE_CLONE_FAILED` / `WORKTREE_OPEN_FAILED`.
- `tests/unit/test_git_worktree_step_log.py` — `test_every_outcome_carries_the_log_and_keeps_its_fields`: unchanged (non-timeout clone error).
- `tests/unit/test_git_worktree_attach_catch_up.py` — `test_a_reused_attach_worktree_that_cannot_fast_forward_is_left_as_it_is`, `test_a_fresh_attach_checkout_that_cannot_fast_forward_is_left_as_it_is`: unchanged — `_catch_up` is not touched.
- `tests/unit/test_git_sync_executor.py` — `test_a_diverged_branch_parks_push_rejected_with_the_output_beside_it`: unchanged (exit 1, no timeout).
- `tests/unit/test_git_sync_step_log.py` — `test_a_diverged_sync_still_parks_and_its_log_ends_with_the_error`, `test_a_head_that_cannot_be_read_leaves_the_outcome_alone` (its `exit_code=124` `"timed out"` error is raised by `rev-parse` inside `head_or_none` and has no `timeout_seconds`): unchanged.
- `tests/unit/test_git_push_executor.py` — `test_a_rejected_push_parks_push_rejected_with_the_remotes_own_words`, `test_a_retry_whose_sync_cannot_fast_forward_parks_on_the_syncs_own_sentence`, `test_a_workdir_push_a_git_error_rejects_parks_push_rejected`: unchanged.
- `tests/unit/test_git_push_retry.py` — `test_two_rejections_park_push_rejected`, `test_a_failing_sync_parks_with_its_own_output`, `test_without_a_declared_retry_a_rejection_parks_at_once`, `test_a_rejected_push_syncs_and_pushes_again`, `test_the_bound_is_max_syncs`: unchanged — loop and non-timeout sentences untouched.
- `tests/unit/test_git_push_remote_reason.py` — all tests (`rejected()` and the executor's explanation): unchanged — `rejected` itself is not changed.
- `tests/unit/test_git_push_step_log.py` — `test_every_outcome_carries_the_log_and_keeps_its_fields`: unchanged.
- `tests/unit/test_git_merge_executor.py` — `test_a_conflict_parks_merge_conflict_naming_both_branches`, `test_a_conflict_carries_the_conflicted_files_beside_the_reason`: unchanged (exit 1 conflict).
- `tests/unit/test_git_merge_step_log.py` — `test_the_other_outcomes_carry_the_log_and_keep_their_fields`, `test_a_head_that_cannot_be_read_leaves_the_outcome_alone`: unchanged (no `timeout_seconds`).
- `tests/unit/test_git_merge_resume.py` — `test_continue_with_an_unmerged_path_re_parks_and_touches_nothing`: unchanged — `_resume` path not touched.
- `tests/unit/application/merge_world.py` (`REASON = "merge conflict: …"`) and `tests/unit/application/test_merge_conflict_session.py`: unchanged — conflict path only.
- `tests/unit/application/steps/test_step_log_recorder.py`: unchanged — `GitRecorder` not touched.
- `tests/unit/test_git_submodule_timeout.py`, `tests/unit/test_subprocess_git_network.py` (`timeout_seconds` set by the adapter): unchanged — reference behaviour, not touched.
- e2e: `backend-api/tests/e2e/test_initiative_advance.py:669` asserts `merge conflict: spec/{slug} into main` on a real conflict, not a timeout: unchanged. web-client playwright (`web-client/tests/e2e/*.spec.ts`, `stub-backend.mjs`) and vitest have no hit on these reasons.

Declared behaviour changes: none for any existing test. The only behaviour change is new — a
`GitError` with `timeout_seconds` set now parks with a `… timed out after {seconds} s` sentence in
the four kinds — and it is asserted only in the new test file.

Search: backend-api `src/` and `tests/unit`, `tests/e2e` (pytest, incl. skip/xfail), web-client `src/`, `tests/unit` (vitest), `tests/e2e` (playwright), dashboard `src/`, `templates/` for `timeout_seconds`, `GitError(`, `BASE_CLONE_FAILED`, `WORKTREE_OPEN_FAILED`, `DIVERGED`, `SYNC_FAILED`, `REJECTED`, `REJECTED_BECAUSE`, `rejected(`, `CONFLICT`, `_git_failed`, `_park`, `_conflict`, `LEFT_AS_IS`, `base clone failed`, `worktree open failed`, `sync: branch diverged`, `push rejected`, `sync before retry failed`, `merge conflict`, `timed out`; 20 callers, 33 tests

## End to end

`e2e: no`. The reason is visible through the API (a Run's stop reason) and the repository has
end-to-end suites (`make e2e-api`, `make e2e-ui`), but the defect lives entirely in pure
`application/` executors that copy a string into `StepResult.reason`; the API and UI already
pass any reason through unchanged (no consumer parses these sentences, see Blast radius). Reaching
the branch end to end would need a git transfer that stalls past the adapter's fixed 120 s limit
inside the `aio-e2e` stack, with no setting to lower it (a configurable limit is #50's scope).
The adapter half — a stall raising `GitError` with `timeout_seconds` — is already covered by
`tests/unit/test_subprocess_git_network.py`. The unit tests with the git fake, which the issue
itself names, are the lowest and sufficient level.

## Ignored from the issue

Nothing. The issue asks for no tool, credential, test, CI, rule or workflow change and names no
command to run. Its out-of-scope items (park kind, automatic retry, configurable limit — kept in
#50) are respected, not acted on.
