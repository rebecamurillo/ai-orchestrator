---
status: done
---

## Auto Run Result

Status: done

Test file: `backend-api/tests/unit/application/steps/test_agent_tail_verdict_redaction.py`
(unit, no Postgres, no network; reproduction 1 of ANALYSIS.md).

A `spec-gate` row whose step file holds a Project value in its body and frontmatter is routed
`done` through `agent_tail.tail` with a `run_env` carrying that value. The stored verdict
keeps the value in `verdict.text` and in `verdict.fields`, because `agent_failure.redacted`
copies only `reason` and `park.reason`. A control test (another Project's value) passes
today and must keep passing.

Tests:
- `test_the_verdict_text_carries_no_project_value`: fails today
- `test_the_verdict_fields_carry_no_project_value`: fails today
- `test_another_projects_verdict_keeps_its_text`: passes (control)

Not covered by this reproduction. The other items need a seam the fix creates, and a test
written against it today would fail with a `TypeError` in setup, not on the defect:
- Item 1, instance secrets in park reasons and replies: the redaction goes into the
  infrastructure writers, and those writers take no secrets today.
- Item 3, `record_trajectory`: it has no `run_values` parameter.
- Item 3/5, the read-only readers (`step_detail`, `story_diff`, `prepare_export`): none of
  them has a redactor port.
- The `senior_answer` payload: the Run detail has no source of Project values in the API
  mapping.
The fix should add tests for these items together with their seams.

Last lines of `sh _bmad-output/issues/170/repro.sh` (exit 1):

```
E           : 'rotate s3cr3t-value', 'nested': [{'key': 's3cr3t-value'}]}
E         ?           ++++++++++++

tests/unit/application/steps/test_agent_tail_verdict_redaction.py:68: AssertionError
=========================== short test summary info ============================
FAILED tests/unit/application/steps/test_agent_tail_verdict_redaction.py::test_the_verdict_text_carries_no_project_value
FAILED tests/unit/application/steps/test_agent_tail_verdict_redaction.py::test_the_verdict_fields_carry_no_project_value
2 failed, 1 passed in 0.19s
```
