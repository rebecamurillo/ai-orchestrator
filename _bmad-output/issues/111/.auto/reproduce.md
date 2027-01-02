---
status: done
---

## Auto Run Result

Status: done

Test files:
- backend-api/tests/unit/application/test_initiative_pr_check_pushed_head.py (item 1)
- backend-api/tests/unit/infrastructure/test_github_pull_requests_compare_quoting.py (items 2 and 4)

Failing today, each on its own assertion:
- `test_a_build_that_pushed_the_base_tip_unchanged_is_not_marked_merged`: the pass returns the initiative id instead of `()`.
- `test_base_and_head_are_quoted_into_the_compare_path[main-feat/a#b-…]` and `[feat/50%-main-…]`: the raw path is `…main...feat/a` (the `#b` becomes a fragment) and `…feat/50%...main` (the `%` is not escaped).
- `test_the_compare_request_asks_for_one_commit_per_page`: `per_page` is absent.

Passing today and after the fix (behaviour the fix keeps): a build whose pushed head differs from the base tip is marked merged; an unknown `base_tip` or `head_pushed`, or no `.` record, is marked merged as before; no records port is marked merged as before.

The item 1 test sets `records` on the frozen ports with `object.__setattr__` after construction. The field does not exist yet, so passing it as a keyword would fail with a TypeError while the ports are built. Once the fix adds `records` to `InitiativePrCheckPorts`, the same code overwrites its `None` default.

Last lines of `sh _bmad-output/issues/111/repro.sh` (exit 1):

```
E       AssertionError: assert None == '1'
E        +  where None = get('per_page')
=========================== short test summary info ============================
FAILED tests/unit/application/test_initiative_pr_check_pushed_head.py::test_a_build_that_pushed_the_base_tip_unchanged_is_not_marked_merged
FAILED tests/unit/infrastructure/test_github_pull_requests_compare_quoting.py::test_base_and_head_are_quoted_into_the_compare_path[main-feat/a#b-/repos/o/a/compare/main...feat/a%23b]
FAILED tests/unit/infrastructure/test_github_pull_requests_compare_quoting.py::test_base_and_head_are_quoted_into_the_compare_path[feat/50%-main-/repos/o/a/compare/feat/50%25...main]
FAILED tests/unit/infrastructure/test_github_pull_requests_compare_quoting.py::test_the_compare_request_asks_for_one_commit_per_page
4 failed, 3 passed in 0.26s
```
