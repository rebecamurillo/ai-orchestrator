---
status: done
---

## Auto Run Result

Status: done

Test file(s):
- backend-api/tests/unit/test_git_worktree_attach_catch_up.py

Level: unit (application), over the shared `FakeGit` / `FakeWorkspace` fakes, as ANALYSIS.md names.
The guard test (`test_an_attach_branch_the_row_creates_is_not_synced`) passes today and must keep passing.

Last lines of `sh _bmad-output/issues/5/repro.sh` (exit 1):

```
>       assert result.status == "error"
E       AssertionError: assert 'done' == 'error'
tests/unit/test_git_worktree_attach_catch_up.py:95: AssertionError
=========================== short test summary info ============================
FAILED tests/unit/test_git_worktree_attach_catch_up.py::test_a_reused_attach_worktree_is_brought_to_its_origin_head
FAILED tests/unit/test_git_worktree_attach_catch_up.py::test_a_reused_attach_worktree_that_cannot_fast_forward_parks_diverged
FAILED tests/unit/test_git_worktree_attach_catch_up.py::test_a_fresh_attach_checkout_of_an_existing_branch_is_brought_to_its_origin_head
FAILED tests/unit/test_git_worktree_attach_catch_up.py::test_a_fresh_attach_checkout_of_a_diverged_branch_parks_diverged
4 failed, 1 passed in 0.16s
```
