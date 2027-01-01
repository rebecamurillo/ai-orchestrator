---
status: done
---

## Auto Run Result

Status: done

Test files:
- backend-api/tests/unit/test_subprocess_git_ls_remote_failure.py (adapter, real git against a local bare repo; root cause A plus `_with_conflicts` dropping `timeout_seconds`)
- backend-api/tests/unit/test_git_failures_named_by_cause.py (executors over FakeGit; root cause B)

`sh _bmad-output/issues/135/repro.sh` exits 1. Every failure is an assertion (DID NOT RAISE / wrong reason or park kind). The two exit-2 control cases pass.

Last lines of the failing output:

```
FAILED tests/unit/test_subprocess_git_ls_remote_failure.py::test_a_sync_whose_ls_remote_fails_raises_rather_than_answering_no_upstream
FAILED tests/unit/test_subprocess_git_ls_remote_failure.py::test_a_merge_whose_ls_remote_fails_raises_rather_than_answering_no_upstream
FAILED tests/unit/test_subprocess_git_ls_remote_failure.py::test_a_catch_up_whose_ls_remote_fails_raises_rather_than_moving_nothing
FAILED tests/unit/test_subprocess_git_ls_remote_failure.py::test_a_merge_that_timed_out_with_unmerged_paths_keeps_its_timeout_seconds
FAILED tests/unit/test_git_failures_named_by_cause.py::test_a_sync_whose_fetch_failed_on_authentication_says_sync_failed_with_gits_line
FAILED tests/unit/test_git_failures_named_by_cause.py::test_a_retry_sync_of_a_push_that_failed_on_authentication_says_sync_failed
FAILED tests/unit/test_git_failures_named_by_cause.py::test_a_push_no_remote_refused_says_push_failed_with_gits_line
FAILED tests/unit/test_git_failures_named_by_cause.py::test_a_merge_that_failed_with_no_unmerged_path_parks_misconfigured_merge_failed
FAILED tests/unit/test_git_failures_named_by_cause.py::test_a_failed_fetch_of_an_existing_base_clone_says_base_fetch_failed
FAILED tests/unit/test_git_failures_named_by_cause.py::test_an_attach_catch_up_that_timed_out_says_so_in_its_done_reason
10 failed, 2 passed in 0.57s
```
