---
status: done
---

## Auto Run Result

Status: done

Test file(s):
- backend-api/tests/unit/test_git_merge_diverged_log.py

The diverged case fails on its assertion (no `diverged: not fast-forwarded to origin/main, left as it is`
line in the `git.merge` row's step log); the ahead, level and strictly-behind companions pass and pin that
no such line is written there and that status, reason, park and `output_ref` stay as today.

The FakeGit `diverged=[...]` cases and the `SubprocessGit.diverged` adapter test that ANALYSIS.md lists
are not written here: they need the new port method and fake keyword, so today they would fail with a
TypeError/AttributeError rather than on an assertion. They belong with the fix.

Last lines of `sh _bmad-output/issues/126/repro.sh` (exit 1):

```
>       assert DIVERGED_LINE in lines_of(ctx)
E       AssertionError: assert 'diverged: not fast-forwarded to origin/main, left as it is' in ('> head_sha …/wt/main', …)
tests/unit/test_git_merge_diverged_log.py:140: AssertionError
=========================== short test summary info ============================
FAILED tests/unit/test_git_merge_diverged_log.py::test_a_merge_on_a_diverged_branch_logs_one_diverged_line_and_stays_done
1 failed, 3 passed in 1.11s
```
