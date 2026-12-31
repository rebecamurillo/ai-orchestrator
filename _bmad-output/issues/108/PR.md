# fix: git.worktree, git.sync, git.push and git.merge call a git timeout a refusal (#108)

## Defect

When a git command ran past the adapter's limit (`SubprocessGit`, 120 s), the adapter killed it
and raised a `GitError` with `timeout_seconds` set. `git.submodule` stopped with
`submodule update timed out after 120 s`; the four other git kinds stopped with the sentence they
use for a refusal. The Operator read `base clone failed`, `worktree open failed`,
`sync: branch diverged`, `push rejected`, `sync before retry failed` or
`merge conflict: {from} into {branch}` when git had only been slow. The step log already showed
`timeout after 120 s`; the stop reason did not.

## Root cause

Each `except GitError` handler mapped every `GitError` to one fixed sentence and never read
`error.timeout_seconds`, the field the `Git` port defines to tell a timeout from a refusal
(`backend-api/src/orchestrator/domain/ports/git.py:90`):

- `backend-api/src/orchestrator/application/steps/git_worktree.py:192-193` (`BASE_CLONE_FAILED`) and `:228-229` (`WORKTREE_OPEN_FAILED`)
- `backend-api/src/orchestrator/application/steps/git_sync.py:75-82` (`DIVERGED`)
- `backend-api/src/orchestrator/application/steps/git_push.py:121-122` (`DIVERGED` on a `retry` signal), `:154-156` and `:219-220` (`rejected(...)`), `:160-161` (`SYNC_FAILED`)
- `backend-api/src/orchestrator/application/steps/git_merge.py:113-114` (`CONFLICT`)

A timed-out `GitError` took the refusal's branch and parked with the refusal's sentence.

## Fix

Each handler now picks a timed-out sentence when `error.timeout_seconds is not None` and keeps
its current sentence otherwise, the same decision `git.submodule` makes:

| Kind, git call | Reason on a timeout |
| --- | --- |
| `git.worktree`, clone / fetch of the base | `base clone timed out after {seconds} s` |
| `git.worktree`, branch check / worktree add / dirty check | `worktree open timed out after {seconds} s` |
| `git.sync`, and `git.push`'s sync on a `retry` signal | `sync timed out after {seconds} s` |
| `git.push`, push (root and `workdir`) | `push timed out after {seconds} s` |
| `git.push`, sync inside a declared `retry.max` loop | `sync before retry timed out after {seconds} s` |
| `git.merge` | `merge timed out after {seconds} s: {from} into {branch}` |

`git_sync.sync_failed(error)` holds the sync choice and `git.push` imports it in place of
`DIVERGED`, so both rows still use the same words. Park kinds (`misconfigured`, `push_rejected`,
`merge_conflict`), `output_ref`, the push `retry.max` loop (a timed-out push still uses up one
declared retry), `git.worktree`'s non-stopping `_catch_up`, and the adapter limit are unchanged.
Only `application/` changes: no port, adapter, API schema, contract or template changes.

## Tests

- Reproduction: `backend-api/tests/unit/test_git_kinds_timeout.py` (new, run by
  `_bmad-output/issues/108/repro.sh`). It has nine tests, one per handler. Each queues a
  `GitError` with `timeout_seconds = 120` on `FakeGit` and asserts the timed-out reason,
  `park.reason == reason`, the unchanged park kind, the timeout output as `output_ref`, and
  `  timeout after 120 s` in the step log. Without the production change: 9 failed. With it:
  9 passed.
- Existing tests: none changed. They all raise a `GitError` without `timeout_seconds`, so they
  take the unchanged branch.
- `make lint`: exit 0. `make test`: exit 0 (backend 16283 passed, 2 skipped, domain and
  application at 100 % branch coverage; web-client 4068 passed; dashboard 929 passed).
- End to end: none added (`ANALYSIS.md`: `e2e: no`). The adapter's 120 s limit is fixed, and no
  consumer parses these reasons.

## Not verified

- No real git command was made to stall past the limit. The adapter raising `GitError` with
  `timeout_seconds` is covered only by the existing `tests/unit/test_subprocess_git_network.py`.
- `make e2e-api`, `make e2e-ui` and `make durability` were not run.
- The timed-out `branch_exists` and dirty-check `status` paths in `git.worktree` share the
  `worktree_add` handler. Only the `worktree_add` timeout has a test.
- How the new reasons look in the web-client stop banner was not checked by eye.
- The branch was not rebased onto the current `origin/main` (#131). That merge touches a different
  hunk of `git_push.py`, and the combined tree was not tested.
