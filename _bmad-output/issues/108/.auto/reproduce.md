---
status: done
---

## Auto Run Result

Status: done

Test file(s):
- backend-api/tests/unit/test_git_kinds_timeout.py (unit level, `FakeGit` + `step_fixtures`, as ANALYSIS.md names)

Nine tests, one per `except GitError` handler: `git.worktree` clone / fetch / worktree add,
`git.sync`, `git.push` push / retry-signal sync / declared `retry.max` sync / `workdir` push,
`git.merge`. Each queues a `GitError` with `timeout_seconds = 120` and asserts the
`… timed out after 120 s` reason, `park.reason == reason`, the unchanged park kind, the timeout
output as `output_ref`, and `  timeout after 120 s` in the step log. Every test fails on the
reason assertion alone. A throwaway copy with only the reason checks removed passed 9/9, so
the other assertions already hold. `ruff check`, `ruff format` and `mypy` are clean on the file.

repro.sh: `uv run --locked --directory backend-api pytest -q -p no:cacheprovider tests/unit/test_git_kinds_timeout.py`, exit 1.

Last lines of the failing output:

```
E       AssertionError: assert 'merge confli...ore/bmad-init' == 'merge timed ...ore/bmad-init'
E         - merge timed out after 120 s: feat/epic-1 into chore/bmad-init
E         + merge conflict: feat/epic-1 into chore/bmad-init
tests/unit/test_git_kinds_timeout.py:47: AssertionError
=========================== short test summary info ============================
FAILED tests/unit/test_git_kinds_timeout.py::test_a_base_clone_that_timed_out_says_so_with_its_seconds
FAILED tests/unit/test_git_kinds_timeout.py::test_a_base_fetch_that_timed_out_says_so_with_its_seconds
FAILED tests/unit/test_git_kinds_timeout.py::test_a_worktree_add_that_timed_out_says_so_with_its_seconds
FAILED tests/unit/test_git_kinds_timeout.py::test_a_sync_that_timed_out_says_so_with_its_seconds
FAILED tests/unit/test_git_kinds_timeout.py::test_a_push_that_timed_out_says_so_with_its_seconds
FAILED tests/unit/test_git_kinds_timeout.py::test_a_retry_whose_sync_timed_out_says_so_with_its_seconds
FAILED tests/unit/test_git_kinds_timeout.py::test_a_declared_retry_whose_sync_timed_out_says_so_with_its_seconds
FAILED tests/unit/test_git_kinds_timeout.py::test_a_workdir_push_that_timed_out_says_so_with_its_seconds
FAILED tests/unit/test_git_kinds_timeout.py::test_a_merge_that_timed_out_says_so_with_its_seconds_and_both_branches
9 failed in 0.20s
```
