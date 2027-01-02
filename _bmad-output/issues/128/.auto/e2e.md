---
status: done
---

## Auto Run Result

Status: done

Cases added to the repository's end-to-end suite (`backend-api/tests/e2e`, httpx against the
disposable `aio-e2e` stack, `make e2e` / `make e2e-api`):

- `backend-api/tests/e2e/test_issue_128_working_folder_last_commit.py::test_ac4_the_last_commit_removes_only_the_working_folder`
  — **AC-4** (R-1, R-3). A Run of a fixture template the test owns changes `src/fix.txt`, writes
  the working folder `work/issues/128/` (`issue.md`, `PR.md`, `.auto/e2e.md`), commits and
  pushes, removes the folder, commits with
  `chore: remove the working folder of issue #128 (orchestrator)`, and pushes again. It checks
  the bare origin: the Run is `done`; the branch HEAD has no folder path but still has
  `src/fix.txt` with the same blob as HEAD~1; the HEAD subject is the fixed removal message;
  HEAD~1 holds the folder; and HEAD~1..HEAD touches exactly the folder's files.

Result: passed. It was run in a freshly built `aio-e2e` stack, together with the implementer's
`test_issue_folder_removal.py` (2 passed, 23.4 s), and the stack was torn down afterwards
(`down -v`). On this host, `/work` is writable and is not the stack's `work` volume, so a
failing `git` shim on PATH made the fixture helper create its repositories inside the
container. No test file was changed for this.

Not added as end-to-end cases:

- AC-1, AC-2, AC-3, AC-5, AC-6, AC-7: no client can reach these end to end. They need
  `pr.open` and `pr.merge`, which call GitHub, and the disposable stack has no GitHub; AC-1 is
  a git-adapter integration check. They are covered at integration level by the implementer's
  `tests/unit/test_issue_folder_removal_rows.py` and `tests/unit/test_issue_folder_removal_commit.py`.
- AC-8: unit (template validation), `tests/unit/application/templates/test_issue_folder_removal_plan.py`.
- AC-9: review only (documentation).

No production code and no existing end-to-end test was changed.
