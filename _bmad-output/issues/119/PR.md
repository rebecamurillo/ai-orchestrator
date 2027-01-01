# fix: preflight's "what will run" line did not name the missing field (#119)

## Defect

When a `POST /api/v1/runs/preflight` request lacked a field the plan needs (seen: `template_name`
sent without `template_version`), the `what will run` line read `skip · missing required fields`,
with `start_allowed: false`, `plan_error: null` and `rows: null`. Every other line read `ok`, so the
response did not say which field was absent.

## Root cause

`backend-api/src/orchestrator/application/preflight/checks.py:347-353` (on `main`):
`what_will_run_line` returned the constant text `missing required fields` whenever there was no
plan and no `plan_error`. It could not name the field because `preflight_and_plan` did not keep
that information. `_resolve_tree` (`use_cases/preflight.py:227-228`) returned "no tree, no error"
when `template_name` or `template_version` was `None`. `_run_inputs` (`:281-282`) returned `None`
when the project or repository was absent or did not resolve, or when `base_branch` was `None`.
Neither recorded which field it was, and `Context` had no field to carry it.

## Fix

- `application/use_cases/preflight.py:224`: a new pure `_missing_fields(req, resolved)` returns,
  in the fixed order `template_name, template_version, project_id, repository_id, base_branch`,
  each field the request left `None`. It also lists `project_id` and `repository_id` when the
  Project or Repository did not resolve, whether the id was absent or unknown. These are the same
  conditions `_resolve_tree` and `_run_inputs` test. `preflight_and_plan` passes the result to
  `Context(missing=...)`.
- `application/preflight/checks.py`: `Context` gains `missing: tuple[str, ...] = ()`.
  `what_will_run_line` returns `skip` with the text `missing: <field>[, <field>…]` when `missing`
  is non-empty.
- Unchanged: the `ok` and `fail` (`plan_error`) branches, the line's `skip` status,
  `start_allowed`, `rows`, `plan_error` and the API schema. The `missing required fields` branch
  stays for a `Context` with nothing missing and no plan. `preflight_and_plan` can no longer reach
  it, and its existing unit test still covers it.

## Tests

- Reproduction: `backend-api/tests/unit/application/test_preflight_missing_fields.py`, run by
  `_bmad-output/issues/119/repro.sh`. It has nine cases: each of the five fields left out, an
  unknown `project_id`, an unknown `repository_id`, three fields missing at once (checks the
  order), and an empty `PreflightRequest()` (all five). Each case asserts that the line is `skip`,
  the exact `missing: …` text, `plan_error` null, `rows` null and `start_allowed` false.
  - Without the fix (production files reverted to `origin/main`): 9 failed, each on the text
    assertion (`'missing required fields'`).
  - With the fix: 9 passed.
- Existing tests: none changed. The ones that pin this code path assert `skip` status,
  `plan_error`, `rows`, or the constant text on a `Context` with nothing missing, and none of
  those changed.
- End to end: new `backend-api/tests/e2e/test_preflight_missing_fields.py`. It sends
  `POST /runs/preflight` with a template name, no version and no project or repository, and
  expects `missing: template_version, project_id, repository_id`. It also sends
  `GET /runs/preflight` and expects all five fields. Both cases assert `skip`, a null
  `plan_error` and `start_allowed` false. No shipped template is named and nothing is seeded.
- `make lint`: pass. `make test`: pass (backend 16363 passed, 2 skipped; web-client 4068
  passed; dashboard 929 passed; coverage thresholds held).

## Not verified

- The new e2e case has not run. The fix run's `make e2e` stopped at start-up: the disposable
  `aio-e2e` backend-api container exited with code 127 before any test ran. This review did not
  run `make e2e` or `make e2e-api`.
- `make e2e-ui` was not run. The web-client renders the line text verbatim and its code was not
  changed.
