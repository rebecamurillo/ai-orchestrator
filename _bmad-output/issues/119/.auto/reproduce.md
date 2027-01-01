---
status: done
---

## Auto Run Result

Status: done

Test file(s):
- backend-api/tests/unit/application/test_preflight_missing_fields.py (unit, application level, as ANALYSIS.md names; reuses `ports`/`epic_request`/`line` from `test_preflight_use_case.py`, `plan_fixtures` and the shared fakes)

Cases: each of `template_name`, `template_version`, `project_id`, `repository_id`, `base_branch` left out; an unknown `project_id`; an unknown `repository_id`; three missing at once (the fixed order); `PreflightRequest()` listing all five. Each asserts `what will run` is `skip` with text `missing: <fields>`, `plan_error` null, `rows` null, `start_allowed` false.

`sh _bmad-output/issues/119/repro.sh` exits 1. All 9 tests fail on the text assertion (`status == "skip"` passes first). Last lines of the output:

```
E       AssertionError: assert 'missing required fields' == 'missing: tem..., base_branch'
E         - missing: template_name, template_version, project_id, repository_id, base_branch
E         + missing required fields
tests/unit/application/test_preflight_missing_fields.py:23: AssertionError
FAILED tests/unit/application/test_preflight_missing_fields.py::test_what_will_run_names_the_one_field_the_request_left_out[template_name]
FAILED tests/unit/application/test_preflight_missing_fields.py::test_what_will_run_names_the_one_field_the_request_left_out[template_version]
FAILED tests/unit/application/test_preflight_missing_fields.py::test_what_will_run_names_the_one_field_the_request_left_out[project_id]
FAILED tests/unit/application/test_preflight_missing_fields.py::test_what_will_run_names_the_one_field_the_request_left_out[repository_id]
FAILED tests/unit/application/test_preflight_missing_fields.py::test_what_will_run_names_the_one_field_the_request_left_out[base_branch]
FAILED tests/unit/application/test_preflight_missing_fields.py::test_what_will_run_names_an_unknown_project_id_as_missing
FAILED tests/unit/application/test_preflight_missing_fields.py::test_what_will_run_names_an_unknown_repository_id_as_missing
FAILED tests/unit/application/test_preflight_missing_fields.py::test_what_will_run_lists_several_missing_fields_in_the_fixed_order
FAILED tests/unit/application/test_preflight_missing_fields.py::test_what_will_run_lists_all_five_fields_for_an_empty_request
9 failed in 0.24s
```

Not written: the e2e case ANALYSIS.md describes (`backend-api/tests/e2e/test_preflight_missing_fields.py`). It needs the running compose stack, and repro.sh may not use the network. The unit tests show the defect without it.
