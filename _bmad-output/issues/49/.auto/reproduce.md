---
status: done
---

## Auto Run Result

Status: done

Test files:
- backend-api/tests/unit/application/templates/test_plan_story_file_unparsable.py
- backend-api/tests/unit/application/test_spec_folder_story_frontmatter.py

Run: `sh _bmad-output/issues/49/repro.sh` (exits 1 today).

Last lines of the failing output:

```
E       Failed: DID NOT RAISE PlanError
tests/unit/application/templates/test_plan_story_file_unparsable.py:58: Failed
E       AssertionError: assert [] == [(None, 'e1/s.../1-first.md')]
tests/unit/application/test_spec_folder_story_frontmatter.py:51: AssertionError
E       Failed: DID NOT RAISE PlanError
tests/unit/application/test_spec_folder_story_frontmatter.py:70: Failed
FAILED tests/unit/application/templates/test_plan_story_file_unparsable.py::test_a_story_file_whose_frontmatter_does_not_load_is_a_plan_error_naming_file_and_line
FAILED tests/unit/application/test_spec_folder_story_frontmatter.py::test_a_story_file_whose_frontmatter_does_not_load_is_a_spec_folder_finding
FAILED tests/unit/application/test_spec_folder_story_frontmatter.py::test_the_spec_folder_check_and_the_plan_report_the_same_story_file_defect
3 failed in 0.20s
```

Notes:
- The new reason constant `STORY_FILE_FRONTMATTER_UNPARSABLE` does not exist yet, so the tests read it with `getattr(plan_model, ...)` instead of importing it. That way they fail on the assertion, not on an import error. The tests also pin the code `spec-story-file-frontmatter-does-not-load` and an item holding the story id, the file and `line 4`, as ANALYSIS.md specifies.
- I did not write the `load_with_lines` companion test (`test_lines_did_not_load.py`), because it would pin the name of a field that does not exist yet. The e2e scenario needs the running stack and is not part of repro.sh.
