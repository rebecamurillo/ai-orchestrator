# fix: a leftover in a kept worktree parked every later Run (#142)

## Defect

A Run that ended `failed` or `done` after a row wrote a file with no commit after it left its
worktree `wt/{branch}` dirty. In the issue, `issue.read` wrote `_bmad-output/issues/130/issue.md`
and then the baseline `make test` failed. Each new Run on that branch then stopped at its
`git.worktree` row with `misconfigured · worktree dirty: {path}`. This lasted until `worktree_gc`
removed the worktree after `worktree_retention_days` (default 7). `retry` met the same file
again, `skip_step` walked on over the leftover tree, and no signal cleared the stop.

## Root cause

`backend-api/src/orchestrator/application/steps/git_worktree.py:215-222` (on `main`), in
`_open_worktree`: when the worktree already existed, any non-empty
`git.status(worktree, ignore_submodules=True)` became an `error` with a `misconfigured` park.
Nothing checked whether the dirt was an ordinary leftover of an ended Run. AD-14, as the
Operator amended it on 2027-01-01 (`fb662e2c`, PR #152), says that leftover is kept in a `wip:`
commit and the worktree is reused. The code had not been changed to match. The bug is not a
regression: the rule dates from when the kind was written.

## Fix

Only `git_worktree.py` changes.

- `_open_worktree` (line 226) reads the status once. When it is non-empty, it calls the new
  `_keep_leftover` (line 248). That helper stages the worktree at the root: `Git.stage` with no
  pathspec leaves gitlinks out. It then commits with
  `LEFTOVER_MESSAGE = "wip: leftover of an earlier run (orchestrator)"` and records the commit
  with `records.note_commits(..., "wip")`, the same way the engine's other `wip:` commits are
  recorded. The rest of the reuse path runs unchanged, including the attach catch-up. The
  row's reason is `reused worktree · leftover committed (N files)`, where N is the number of
  porcelain lines.
- The row still parks `misconfigured` with the existing `worktree dirty: {path}` reason in the
  cases AD-14 keeps:
  - `Git.merge_in_progress` is true, or the status has unmerged paths
    (`rules/merge_conflict.unmerged_paths`).
  - The bound `ProtectedPaths` rule reports a hit on a leftover path. Paths are parsed with
    `rules/porcelain.entry`, as `git_commit` does.
  - `merge_in_progress`, `stage` or `commit` raises `GitError`. Git's output goes in
    `output_ref`.
- No file is deleted, and no worktree is removed or re-created. The walker's step sequence,
  `DBOS_APPLICATION_VERSION`, settings, signals and the API are unchanged.
- The module docstring now states the amended rule.

## Tests

- **Reproduction:** `sh _bmad-output/issues/142/repro.sh` runs
  `backend-api/tests/unit/test_git_worktree_leftover.py`.
  - With `git_worktree.py` restored to `origin/main`: 3 failed, 4 passed. The two leftover
    tests ended `error` / `worktree dirty` instead of `done`, and the commit-failure test had
    no `output_ref`.
  - With the fix: 7 passed. The four tests that already passed guard the kept refusals
    (protected anchor, merge in progress, `UU` unmerged path) and clean reuse.
- **Existing tests revised** in `backend-api/tests/unit/test_git_worktree_executor.py`. Each
  is declared in ANALYSIS.md's blast radius (Operator decision on #142, 2027-01-01, AD-14
  amended), and each docstring cites it:
  - `test_a_dirty_worktree_parks_misconfigured_naming_the_path` →
    `test_a_dirty_worktree_with_a_merge_in_progress_parks_misconfigured_naming_the_path`. It
    keeps every refusal assertion on the refusal AD-14 keeps (a merge in progress), and adds
    that nothing is staged or committed.
  - `test_a_modified_tracked_file_still_refuses_once_submodules_are_ignored` →
    `test_a_modified_tracked_file_is_still_counted_once_submodules_are_ignored`. It asserts
    the leftover-committed reason, the single `status(..., True)` call, the root-scope
    `stage` with no pathspec, and the `wip:` commit.
  - `test_a_dirty_worktree_is_refused_on_the_attach_path_too` →
    `test_a_dirty_worktree_on_the_attach_path_is_committed_then_caught_up`. It asserts the
    commit, the `sync` catch-up, and that no `worktree_add` happened.
- **End to end:** new `backend-api/tests/e2e/test_worktree_leftover.py` with a module-owned
  template and a fresh bare origin. Run 1 attaches a branch, writes `leftover.txt` and fails.
  Run 2 on the same branch must reach `done`. Its `checkout` reason must start with
  `reused worktree · leftover committed`, and the worktree's newest commit subject must start
  with `wip:`.
- `make lint`: exit 0.
- `make test`: exit 0. Backend: 16506 passed, 2 skipped, with domain and application at 100 %
  branch coverage. web-client: 4083 passed. dashboard: 929 passed.

## Not verified

- The new end-to-end case has not run. The fix Run's attempt at the `make e2e` sequence
  stopped before pytest: the disposable `aio-e2e` backend container exited with code 127.
  This review did not run `make e2e`, `make e2e-api`, `make e2e-ui` or `make durability`.
- Real git was not exercised for the leftover commit. This covers a worktree holding
  submodules, where `Git.stage`'s root scope must leave gitlinks out, and a pre-commit hook
  or identity setting that makes `git commit` fail. Only the unit fakes cover these paths.
- `N` in `leftover committed (N files)` counts porcelain lines, so a rename counts as one.
  No test checks it against a real `git status`.
