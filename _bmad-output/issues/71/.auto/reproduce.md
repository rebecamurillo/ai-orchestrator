---
status: done
---

## Auto Run Result

Status: done

Test file: `backend-api/tests/unit/application/test_consult_approval_unfrozen.py` (unit, application level, through `AgentExecutor().execute` on a consult attempt, reusing `consult_fixtures`, `FakeWorkspace`, `FakeHarness` and the helpers of `test_consult_approval_run.py`).

All 11 tests fail on their assertions today: an existing unfrozen file (with a non-empty frozen set, an empty one, mixed with a frozen file, or on a hub row) is refused with `approved file is not a frozen test file`. The missing-file, directory, outside-workdir, `..`/absolute and architecture-spine refusals return that same message instead of `does not exist`, `outside the working directory` or `is an anchor`. `repro.sh` exits 1.

Last lines of `sh _bmad-output/issues/71/repro.sh`:

```
E       AssertionError: assert Park(kind='blocked', reason='... consult failed: approved file is not a frozen test file: tests/old.py', path='epics[0].stories[3].build') is None
...
FAILED tests/unit/application/test_consult_approval_unfrozen.py::test_a_directory_is_not_an_existing_file
FAILED tests/unit/application/test_consult_approval_unfrozen.py::test_a_hub_row_refuses_a_path_outside_its_workdir
FAILED tests/unit/application/test_consult_approval_unfrozen.py::test_a_path_leaving_the_worktree_is_outside_the_working_directory[../x/tests/a.py]
FAILED tests/unit/application/test_consult_approval_unfrozen.py::test_a_path_leaving_the_worktree_is_outside_the_working_directory[/etc/tests/a.py]
FAILED tests/unit/application/test_consult_approval_unfrozen.py::test_the_architecture_spine_is_never_approved_even_when_it_exists
============================== 11 failed in 0.22s ==============================
```
