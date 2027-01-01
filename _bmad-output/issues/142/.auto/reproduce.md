---
status: done
---

## Auto Run Result

Status: done

Test file: `backend-api/tests/unit/test_git_worktree_leftover.py` (unit level, as ANALYSIS.md names it; shared `FakeGit`, `FakeWorkspace`, `step_fixtures`, and the existing `Hits` ProtectedPaths double from `test_git_commit_executor.py`).

Three tests fail today on the defect's own assertions:
- `test_a_leftover_untracked_file_is_committed_as_wip_and_the_worktree_is_reused`: status is `error` (`worktree dirty: …`), expected `done`.
- `test_a_leftover_modified_file_is_committed_and_counted_on_the_reuse_reason`: same.
- `test_a_leftover_that_a_commit_refuses_parks_dirty_with_gits_output`: `output_ref` is `None`, expected git's output. No commit is attempted today.

Four refusal and clean-reuse guards pass today and must stay green after the fix: protected anchor, merge in progress, unmerged `UU` paths, clean worktree.

The script `sh _bmad-output/issues/142/repro.sh` exits 1. Its last lines:

```
E       AssertionError: worktree dirty: /work/acme/widgets/wt/chore/bmad-init
E       assert 'error' == 'done'
...
E       AssertionError: assert None == 'fatal: unable to write index'
=========================== short test summary info ============================
FAILED tests/unit/test_git_worktree_leftover.py::test_a_leftover_untracked_file_is_committed_as_wip_and_the_worktree_is_reused
FAILED tests/unit/test_git_worktree_leftover.py::test_a_leftover_modified_file_is_committed_and_counted_on_the_reuse_reason
FAILED tests/unit/test_git_worktree_leftover.py::test_a_leftover_that_a_commit_refuses_parks_dirty_with_gits_output
3 failed, 4 passed in 0.39s
```
