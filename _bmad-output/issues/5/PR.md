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
  - A branch that cannot be fast-forwarded (diverged, or the fetch failed) raises `GitError`. The row does not park: it ends `done`, the branch is left as it is, the reason says `not fast-forwarded to origin/<branch>, left as it is` (after `reused worktree · ` on the reuse path), git's output is in `output_ref`, and a warning is logged. A build Run's per-story `git.merge` row absorbs a diverged branch, and `git.push` parks on one that is still diverged.
- What `sync` printed on success is the row's `output_ref`, so a fast-forward shows in the step log.
- The row's `RunUpdates` are returned as before, so the worktree is recorded in `run.worktrees`.
- The `done` reason is unchanged when the catch-up succeeded (`reused worktree` or none).
- There is no port, adapter, schema or `DBOS_APPLICATION_VERSION` change. The new call is one more port call inside the same engine step.

## Tests

- **Unit:** `backend-api/tests/unit/test_git_worktree_attach_catch_up.py`, run by `_bmad-output/issues/5/repro.sh`. It covers:
  - a reused worktree, and a fresh checkout of an existing branch, are synced;
  - a fast-forward shows in `output_ref`;
  - a branch that cannot be fast-forwarded is left as it is: `done`, no park, the reason above, git's output in `output_ref`, the worktree recorded, on both paths;
  - a branch the row creates, a reused worktree whose branch the Run created, and a row without `mode: attach` are not synced.
- **New end-to-end test:** `backend-api/tests/e2e/test_attach_catch_up.py`.
  - Two attach Runs use one branch of a fresh bare origin, with a commit pushed from outside between them.
  - The second Run's checkout is `reused worktree`, and its `shell` row must find the pushed file.
  - It uses its own fixture template, not a shipped one.
- **Existing tests:** none changed. The behaviour change for attach rows is that a reused or checked-out branch is fast-forwarded to origin. No existing assertion pins the old behaviour.
- `make lint`: exit 0.
- Backend unit tests: 16222 passed, 3 skipped, in a copy without `.git`. The 25 failures there are the tests that need a git checkout (`test_gitignore`, `test_makefile_dashboard`, `test_push_images`, `test_host_docs`, `test_install_operator_skills`). `git_worktree.py` has 100 % line and branch coverage under the worktree tests. `make test` itself was not run.

## Not verified

- No command in this review ran the end-to-end test. The fix step reports it passing on the disposable `aio-e2e` stack and failing with the original `git_worktree.py`. That run happened inside the backend container, not through `make e2e` / `make e2e-api`. The e2e test covers the fast-forward only.
- The full `make e2e-api` suite was not run.
- The left-as-it-is path was tested with the fake `Git` only, not against real git in a real Run.

Refs #5
