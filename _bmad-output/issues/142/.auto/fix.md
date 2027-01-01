---
status: done
---

## Auto Run Result

Status: done

The root cause ANALYSIS.md names is confirmed: `_open_worktree` in
`backend-api/src/orchestrator/application/steps/git_worktree.py` turned any dirty status into a
`misconfigured` park. It now follows amended AD-14. A new helper, `_keep_leftover`, stages the
reused worktree at the root and commits it as
`LEFTOVER_MESSAGE = "wip: leftover of an earlier run (orchestrator)"`. It records the commit
with `records.note_commits(..., "wip")`, and the row ends `done` with the reason
`reused worktree · leftover committed (N files)`. The row still parks with the `DIRTY` reason in
these cases:
- a merge is in progress
- the index has unmerged paths
- a leftover path is a protected-path hit
- `merge_in_progress`, `stage` or `commit` raises a `GitError`; git's output goes in `output_ref`

The row reads `status` once and reuses that answer. The module docstring now states the amended
rule.

### Files changed

- `backend-api/src/orchestrator/application/steps/git_worktree.py`: the fix.
- `backend-api/tests/unit/test_git_worktree_executor.py`: the three tests that ANALYSIS.md's
  Blast radius declares, revised for issue #142 (Operator decision 2027-01-01, AD-14 amended):
  - `test_a_dirty_worktree_parks_misconfigured_naming_the_path` →
    `test_a_dirty_worktree_with_a_merge_in_progress_parks_misconfigured_naming_the_path`. It
    keeps every old assertion on the refusal AD-14 keeps, and adds assertions that nothing is
    staged or committed.
  - `test_a_modified_tracked_file_still_refuses_once_submodules_are_ignored` →
    `test_a_modified_tracked_file_is_still_counted_once_submodules_are_ignored`. It asserts the
    done reason, the root-scope `stage` with no pathspec, the `wip:` commit, and the
    `status(..., True)` call.
  - `test_a_dirty_worktree_is_refused_on_the_attach_path_too` →
    `test_a_dirty_worktree_on_the_attach_path_is_committed_then_caught_up`. It asserts the
    commit, the `sync` call, and that no `worktree_add` happened.
- `backend-api/tests/e2e/test_worktree_leftover.py` (new; ANALYSIS.md says `e2e: yes`). Run 1
  attaches a branch, writes `leftover.txt` and fails with `on_fail: fail`. Run 2 on the same
  branch reaches `done`, its `checkout` reason starts with `reused worktree · leftover
  committed`, and the worktree's newest commit subject starts with `wip:`.

repro.sh, repro-files.txt and `tests/unit/test_git_worktree_leftover.py` are unchanged.

### Commands

- `sh _bmad-output/issues/142/repro.sh`: 7 passed (before the fix: failing).
- `make lint`: exit 0 (ruff, mypy, import-linter, eslint, prettier, tsc, test pairs, env
  contract). The first run found two ruff errors in my own change, one line too long and one
  PLR0913; both were fixed and lint was run again.
- `make test`: exit 0. Backend: 16506 passed, 2 skipped. Domain and application branch
  coverage is 100 %, with `git_worktree.py` at 100 %. web-client vitest: 4083 passed.
  dashboard vitest: 929 passed.
- E2E: I ran the `make e2e` sequence by hand in the disposable `aio-e2e` project, limited to
  `tests/e2e/test_worktree_leftover.py` and `tests/e2e/test_attach_catch_up.py`. No other
  containers were running. It did not reach pytest: the `aio-e2e-backend-api-1` container
  exited with code 127 right after it started, and the trap's `down -v` removed the stack. This
  is a problem with this machine's Docker environment, not a test result. The new e2e case has
  not been run and needs `make e2e` in CI or on a working stack.
