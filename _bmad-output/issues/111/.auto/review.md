---
status: done
---

## Auto Run Result

Status: done

Checks:
1. **Root cause.** `_build_keys` now consults the build Run's `.` record before any GitHub call. That is the cause ANALYSIS.md names: `_landed` inferring "landed" from `identical` alone. The compare URL quoting and `per_page` are fixed at `pull_requests.py:52`. There is no special case for the test's input.
2. **The reproduction shows the defect.** The three production files were reverted through a saved patch, then restored; the tree is as found. Without the fix, repro.sh gave 4 failed and 3 passed. With the fix, it gave 7 passed. The tests assert behaviour: the return value, the stored `pr_merged_at`, the raw request path and the query.
3. **Nothing unrelated.** There are three production hunks, all part of the fix. There is no formatting churn and no dependency, CI or config change.
4. **Existing tests.** None were changed.
5. **Rules.**
   - Layering: `application` imports only domain ports and entities.
   - Test pairs and the import-linter pass in `make lint`.
   - The one comment states a hazard and the dated decision.
   - No secrets.
6. **Edge cases.**
   - Covered by tests: a missing record, an unknown `base_tip` or `head_pushed`, and no records port all behave as before.
   - Not covered: a no-commit build whose push moved the branch to a newer base tip (a `sync_first` retry). This is noted in PR.md "Not verified". It is outside the Operator's stated rule, which is "both known and equal".
   - Observation, not a defect of this change: the `RunRepositoryRecord` docstring says "no status, route, retry or park reads them". The job now reads the record to decide `pr_merged_at`. The Operator's decision of 2027-01-01 names this read explicitly.
7. **The reproduction is unchanged.** `git diff 9c598a7f` touches only the three production files. repro.sh, the repro test files, conftest, test config, markers and the runner's test lists are untouched.

Fixes applied by this review: none needed.

Commands:
- `sh _bmad-output/issues/111/repro.sh`: 7 passed.
- `make lint`: exit 0.
- `make test`: exit 0. Backend: 16575 passed, 2 skipped. web-client: 4083 passed. dashboard: 929 passed.
