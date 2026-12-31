---
status: done
---

## Auto Run Result

Status: done

Test files:
- backend-api/tests/unit/application/rules/test_porcelain_quoted_paths.py (pure parsers + the
  commit guard in-process with a real `FrameAnchors`; the reported symptom is
  `test_the_commit_guard_parks_on_an_agents_file_in_a_folder_whose_name_holds_a_space`)
- backend-api/tests/unit/test_subprocess_git_quoted_status.py (real `git` through `SubprocessGit`,
  untracked and staged `my dir/AGENTS.md`)

Run: `sh _bmad-output/issues/130/repro.sh` → exit 1, 15 failed, every one on its assertion.

Last lines of the failing output:

```
>       assert result.status == "error"
E       AssertionError: assert 'done' == 'error'
...
E       At index 0 diff: Change(path='"my dir/AGENTS.md"', kind='added') != Change(path='my dir/AGENTS.md', kind='added')
...
E       assert Change(path='my dir/AGENTS.md', kind='added') in (Change(path='"my dir/AGENTS.md"', kind='added'),)
E        +  and   (Change(path='"my dir/AGENTS.md"', kind='added'),) = <function uncommitted at 0x...>('A  "my dir/AGENTS.md"\n')
tests/unit/test_subprocess_git_quoted_status.py:86: AssertionError
FAILED tests/unit/application/rules/test_porcelain_quoted_paths.py::test_the_commit_guard_parks_on_an_agents_file_in_a_folder_whose_name_holds_a_space
FAILED tests/unit/application/rules/test_porcelain_quoted_paths.py::test_an_unmerged_quoted_path_is_named_unquoted
FAILED tests/unit/test_subprocess_git_quoted_status.py::test_an_untracked_agents_file_in_a_spaced_folder_is_read_as_its_real_path
FAILED tests/unit/test_subprocess_git_quoted_status.py::test_a_staged_agents_file_in_a_spaced_folder_is_read_as_its_real_path
15 failed in 0.89s
```

Not written here: the e2e case ANALYSIS.md describes under "End to end"
(`tests/e2e/test_quoted_anchor_path.py`). Its Reproduction section names the unit level as the
lowest that shows the defect, and the unit tests above reproduce it without a stack.
