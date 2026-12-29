# fix: an attached worktree starts on a stale branch head (#5)

## Defect

A Run whose `git.worktree` row has `with {mode: attach}` could start on an out-of-date local branch:

- A worktree kept from an earlier Run was reused as it was. Commits pushed to the branch since then were not there. Every later row read and committed on the old HEAD, and the Run parked `push_rejected` · `sync: branch diverged` at the first `git.sync` / `git.push`.
- When a fresh checkout's local branch in the base clone had diverged from origin, the row checked it out and still ended `done`. Nothing parked until the push.

Both times the operator had to rebase or reset the branch by hand, then `retry`.

## Root cause

`backend-api/src/orchestrator/application/steps/git_worktree.py:175-195` (`_open_worktree`) never brought the branch to `origin/{branch}`, which AD-7 requires of an attach row ("takes the declared branch by its exact name at its origin head"):

- **Reuse path.** A clean existing worktree returned `done · reused worktree` without moving its branch. `_ensure_base` only fetches into the base clone, which updates `refs/remotes/origin/*` and never moves a linked worktree's checked-out branch.
- **Fresh path.** `worktree_add` (`infrastructure/git/worktrees.py:152-157`) tries a fast-forward through `_attempt`, which swallows a failure. A diverged branch was therefore checked out without any error.

## Fix

`backend-api/src/orchestrator/application/steps/git_worktree.py`:

- A new helper, `_catch_up`, calls `Git.sync(worktree, branch)` after `_open_worktree` succeeds. It runs only on the `mode: attach` path, and only when the row did not create the branch. A branch the row creates is made at `origin/{base}`, so origin holds nothing for it to catch up to.
- What `sync` does:
  - A branch that is behind is fast-forwarded (`merge --ff-only FETCH_HEAD`).
  - A branch that is level with origin, ahead of it, or not held by origin is left alone.
  - A diverged branch raises `GitError`. The row then parks `error` + `Park(kind="push_rejected", reason="sync: branch diverged")` with git's output in `output_ref`. That is the same shape and reason `git.sync` and `git.push` already use (`DIVERGED` is imported from `git_sync`).
- The park also carries the row's `RunUpdates`, so the worktree is recorded in `run.worktrees`. A fresh checkout is already on disk when it parks, and `cancel` and `worktree_gc` only remove worktrees that `run.worktrees` names.
- The `done` reason is unchanged (`reused worktree` or none).
- There is no port, adapter, schema or `DBOS_APPLICATION_VERSION` change. The new call is one more port call inside the same engine step.

## Tests

- **Reproduction:** `backend-api/tests/unit/test_git_worktree_attach_catch_up.py`, run by `_bmad-output/issues/5/repro.sh`.
  - With `git_worktree.py` reset to `origin/main`: 4 failed, 1 passed. The passing one is the guard: a branch the row creates is not synced.
  - With the fix: 5 passed.
  - The tests cover:
    - a reused worktree is synced;
    - a reused worktree that cannot fast-forward parks diverged;
    - a fresh checkout of an existing branch is synced;
    - a fresh checkout of a diverged branch parks diverged.
- **New unit test:** `backend-api/tests/unit/test_git_worktree_attach_park_records.py` checks that a fresh attach checkout which parks diverged returns `run_updates` naming the worktree (`branch`, `path`, `created_branch=False`). It fails if `run_updates` is removed from the park.
- **New end-to-end test:** `backend-api/tests/e2e/test_attach_catch_up.py`.
  - Two attach Runs use one branch of a fresh bare origin, with a commit pushed from outside between them.
  - The second Run's checkout is `reused worktree`, and its `shell` row must find the pushed file.
  - It uses its own fixture template, not a shipped one.
- **Existing tests:** none changed. ANALYSIS.md lists two behaviour changes for attach rows: a reused or checked-out branch is fast-forwarded to origin, and a diverged one parks `push_rejected`. No existing assertion pins the old behaviour.
- `make lint`: exit 0.
- `make test`: exit 0 (backend 16246 passed, 2 skipped; web-client 4068 passed; dashboard 929 passed).

## Not verified

- No command in this review ran the end-to-end test. The fix step reports it passing on the disposable `aio-e2e` stack and failing with the original `git_worktree.py`. That run happened inside the backend container, not through `make e2e` / `make e2e-api`, and it predates the `run_updates` addition on the park.
- The full `make e2e-api` suite was not run.
- No test checks against real git and a real Run that `cancel` or `worktree_gc` removes a worktree recorded by a diverged park. The unit test checks only that the park records it.
- The operator's rescue after the new park (rebase in the worktree, then `retry`) was not exercised end to end.
