---
status: done
---

## Auto Run Result

Status: done

Findings, one per check:

1. Root cause: the information about which field was missing is now computed where the request
   is resolved (`use_cases/preflight.py:224`, `_missing_fields`) and carried on `Context.missing`
   to `what_will_run_line` (`preflight/checks.py:356-357`). It uses the same conditions that
   `_resolve_tree` and `_run_inputs` test: `None` template name, version or base branch, and a
   Project or Repository that did not resolve. Nothing is special-cased for the test input.
2. The reproduction asserts the exact line text, the status, `plan_error`, `rows` and
   `start_allowed`. With the two production files reverted to `origin/main`, repro.sh gave
   9 failed. With them restored, 9 passed. The files were restored from a temporary copy, not the
   stash, and `git status` was identical before and after.
3. Nothing unrelated changed: two production hunks, one new e2e file and the `_bmad-output/`
   issue files. No formatting churn, and no dependency or CI change.
4. No existing test was changed. The `missing required fields` branch is kept for an empty
   `missing`, so `test_checks.py::test_what_will_run_skips_when_nothing_was_attempted` still holds.
5. The rules hold. The change is pure `application/` code with no I/O import, and `make lint`
   passed (import-linter, test pairs). The e2e file is under `tests/e2e/`, uses the existing
   `authenticated` fixture and pins no shipped template. The field comment names a constraint.
   No secrets.
6. Edge cases:
   - Empty request: all five fields are listed.
   - Unknown ids: listed as missing.
   - Several fields missing: listed in the fixed order.
   - Unknown template, with name and version both present: stays the `plan_error` `fail` branch,
     which takes precedence.
   - An empty-string `project_id`/`repository_id` does not resolve, so it is listed.
   - The case with nothing missing and no plan cannot be reached from `preflight_and_plan`.
     The fallback branch is kept for it.
7. `git diff e277dabe` touches only the two production files. The new e2e file is untracked.
   There is no change to test configuration, conftest, fixtures, markers or runner lists.

Fixed in review: nothing; no defect found.

Commands run in review:
- `sh _bmad-output/issues/119/repro.sh`: 9 failed without the fix, 9 passed with it.
- `make lint`: exit 0.
- `make test`: exit 0. Backend 16363 passed and 2 skipped, web-client 4068 passed, dashboard
  929 passed.
- Not run: `make e2e`. The new e2e case remains unexecuted, as stated in PR.md.
