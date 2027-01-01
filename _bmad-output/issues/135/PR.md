# fix: git failures named by one fixed cause, failed ls-remote read as no upstream (#135)

## Defect

When a git command failed for any reason other than a timeout, the step named it after a cause that had not happened:

- `git.sync`, and the sync `git.push` runs on a `retry`, said `sync: branch diverged` even when the fetch failed on authentication.
- `git.push` said `push rejected` when no remote refused anything (authentication or network failure).
- `git.merge` parked `merge_conflict` with `merge conflict: X into Y` when no file was conflicted (failed fetch, failed `merge --abort`, refused catch-up fast-forward). On an initiative Run this opened a merge session, and the web banner showed "merge conflict" with no files.
- `git.worktree` said `base clone failed` when the clone existed and only its fetch failed.

A failed `ls-remote` (revoked token, missing remote) read as "origin does not hold the branch": `git.sync` and `git.merge` ended `done · no upstream · no-op` and the Run went on as if the merge had happened. A merge that timed out with unmerged paths said "merge conflict", and an attach catch-up that timed out ended `done` without mentioning the timeout.

## Root cause

Two causes, both where a failure is mapped to its meaning (base `a86477010`):

- **A.** `backend-api/src/orchestrator/infrastructure/git/worktrees.py:99-102` (`_origin_holds`) and `backend-api/src/orchestrator/infrastructure/git/catch_up.py:46-48` ran `ls-remote --heads` through `SubprocessGit._attempt`, which turns every non-timeout non-zero exit into `None`. Without `--exit-code`, git also exits 0 with empty output for an absent ref, so "absent" and "broken" could not be told apart; both read as "not held".
- **B.** Each executor mapped every non-timeout `GitError` to one fixed reason: `application/steps/git_sync.py:96-100` (`sync_failed` → `DIVERGED`), `application/steps/git_push.py:174-177` (`_push_failed` → `rejected()`, which falls back to `push rejected`), `application/steps/git_merge.py:114-119` (every error → `_conflict`, park `merge_conflict`), `application/steps/git_worktree.py:191-197` (one reason for fetch and clone). The adapter carried no fact to tell causes apart (only `timeout_seconds`), and `worktrees.py:395-399` (`_with_conflicts`) rebuilt the error without copying `timeout_seconds`.

## Fix

- `infrastructure/git/catch_up.py`: new `origin_holds` runs `ls-remote --exit-code --heads origin -- refs/heads/{branch}` through `_run`. Exit 0 is held, exit 2 is not held (the existing no-op), any other exit re-raises. `sync`, `merge` and `catch_up` use it; `_origin_holds` is removed. It lives in `catch_up.py` because `worktrees.py` is at its size cap.
- `GitError` moves to `domain/ports/git_error.py` (re-exported from `domain/ports/git.py`, so no importer changes) and gains `diverged: bool = False` and `unmerged_paths: tuple[str, ...] = ()`.
- `worktrees.py`: `sync` catches a refused `merge --ff-only FETCH_HEAD` and marks it `diverged` when `merge-base --is-ancestor HEAD FETCH_HEAD` fails; `_with_conflicts` records the unmerged paths and copies `timeout_seconds`.
- Executors, with a shared `last_line` (last non-empty line of the redacted output, cut at 300 characters) in `git_sync.py`:
  - `sync_failed`: timeout, then `sync: branch diverged` only when `diverged`, otherwise `sync failed: {line}`. Park kind stays `push_rejected`.
  - `_push_failed`: timeout, then `rejected()` only when a line starts with `! [rejected]` or `! [remote rejected]`, otherwise `push failed: {line}`. Park kind stays `push_rejected`.
  - `git.merge`: timeout or unmerged paths keep the `merge_conflict` park (a timeout with unmerged paths now reads `merge timed out after N s: …`); otherwise park `misconfigured` with `merge failed: {line}`. The `continue` resume path is unchanged.
  - `git.worktree`: a failed fetch of an existing base clone says `base fetch failed`; a failed clone keeps `base clone failed`. An attach catch-up that timed out appends `· timed out after N s` to its `done` reason.

No park kind, signal, setting, template or walker step is added; `DBOS_APPLICATION_VERSION` is unchanged.

## Tests

- Reproduction (`_bmad-output/issues/135/repro.sh`): `backend-api/tests/unit/test_subprocess_git_ls_remote_failure.py` (real git against a local bare repository with a broken `origin`; sync, merge and catch-up must raise; exit-2 controls stay no-ops; a timed-out conflicted merge keeps `timeout_seconds`) and `backend-api/tests/unit/test_git_failures_named_by_cause.py` (executors over `FakeGit`, one case per reason). With the production change removed: 10 failed, 2 passed (the two exit-2 controls). With it: 12 passed.
- New: `backend-api/tests/unit/test_git_error_causes.py` pairs `git_error.py` and covers `origin_holds` exit codes, a fetch failure after a successful `ls-remote`, diverged versus non-diverged fast-forward refusal, and unmerged paths on a real conflict.
- Existing tests revised, each for the behaviour change declared in issue #135 (lead's decision of 2027-01-01) and listed in ANALYSIS.md:
  - `test_git_sync_executor.py::test_a_diverged_branch_parks_push_rejected_with_the_output_beside_it`, `test_git_sync_step_log.py::test_a_diverged_sync_still_parks_and_its_log_ends_with_the_error`, `test_git_push_executor.py::test_a_retry_whose_sync_cannot_fast_forward_parks_on_the_syncs_own_sentence`: the fixture error is marked `diverged`; assertions unchanged. The plain-error case is asserted as `sync failed: …` in the new file.
  - `test_git_merge_executor.py` `a_conflict()` carries the unmerged path `src/app.py`; assertions unchanged. The no-unmerged-path case is asserted as `misconfigured` in the new file.
  - `test_git_worktree_executor.py::test_a_failed_fetch_parks_misconfigured_with_gits_output_instead_of_raising`: `BASE_CLONE_FAILED` → `BASE_FETCH_FAILED`; park kind and `output_ref` assertions unchanged.
- `make lint`: exit 0. `make test`: exit 0 (backend 16492 passed, 2 skipped, domain+application 100 % branch coverage; web-client 4083 passed; dashboard 929 passed).
- No end-to-end case was added (ANALYSIS.md `e2e: no`): the e2e stack has no deterministic way to revoke a credential or break a remote partway through a Run.

## Not verified

- `make e2e-api`, `make e2e-ui` and `make durability` were not run. The existing e2e merge-conflict scenarios (`backend-api/tests/e2e/test_initiative_advance.py`) are expected to still park `merge_conflict`, because the adapter finds unmerged paths there; no command of this Run checked it.
- Behaviour against a real hosted remote (GitHub) with a revoked token: the tests use a local bare repository with a missing `origin` path.
- The web banner for a merge failure that now parks `misconfigured` was not viewed; its code is unchanged.
