---
e2e: yes
---

# Issue #119 — Preflight says "missing required fields" without naming the field

## Symptom

`POST /api/v1/runs/preflight` with a request that lacks a field the plan needs (seen:
`template_name` sent without `template_version`, every template input present) answers the
`what will run` line as `skip · missing required fields`, with `start_allowed: false`,
`plan_error: null`, `rows: null`. Every other line reads `ok`, so nothing tells the operator
which field is absent.

## Expected and actual

- Expected: the line stays `skip` (not a 422, not a `fail`) and names each field the request
  did not carry, or that did not resolve, out of `template_name`, `template_version`,
  `project_id`, `repository_id`, `base_branch` — e.g. `skip · missing: template_version`.
- Actual: the fixed text `missing required fields`, whatever is missing.

Confirmed on this branch (HEAD 199477a1 = origin/main): the sentence is still there;
`git log -S"missing required fields"` shows it only in 4c7f3bd0 (story 4-3, where it was
introduced), and no later commit changes it.

## Root cause

`backend-api/src/orchestrator/application/preflight/checks.py:347-353`:

```python
def what_will_run_line(ctx: Context) -> Line:
    """Line 12: the rows `plan_run` would persist, or the `plan_error` naming why not."""
    if ctx.plan is not None:
        return Line(CHECK_WHAT_WILL_RUN, "ok", f"{len(ctx.plan.rows)} rows")
    if ctx.plan_error is not None:
        return finding_line(CHECK_WHAT_WILL_RUN, ctx.plan_error)
    return Line(CHECK_WHAT_WILL_RUN, "skip", "missing required fields")
```

Line 353 is the first place the program does other than it should: it writes a constant
sentence. It cannot name the field because the information is dropped earlier, in
`backend-api/src/orchestrator/application/use_cases/preflight.py`:

- `:227-228` (`_resolve_tree`): `if name is None or version is None: return None, None` —
  a missing `template_name` or `template_version` becomes "no tree, no error", with no
  record of which one.
- `:281-282` (`_run_inputs`): `if project is None or repository is None or req.base_branch is None: return None`
  — a missing or unresolved project/repository, or a missing base branch, becomes `None`.
  `project` and `repository` are `None` both when the id was absent and when
  `ports.projects.get` / `ports.repositories.get` found nothing (`:179-180`).
- `:251-252` (`_build_plan`): `if resolved.tree is None or inputs is None: return None, None`.

So `Context` (`checks.py:54-77`) reaches `what_will_run_line` with `plan=None`,
`plan_error=None`, and no field saying what was missing; `Context` does not even carry the
resolved Project. The only reachable text is the constant one.

## Reproduction

- Level: unit (application, no Postgres, no network) — the defect is pure logic in
  `application/`.
- File: new `backend-api/tests/unit/application/test_preflight_missing_fields.py`, built like
  `tests/unit/application/test_preflight_use_case.py` (its `ports(...)`/`epic_request(...)`
  shape, `tests/unit/application/templates/plan_fixtures.py`, the shared fakes in
  `tests/unit/fakes/` — no new doubles). It owns its fixture template, pins no shipped
  template content (hard rule 6).
- Failing assertion (today the text is `"missing required fields"`):

  ```python
  result = run_preflight(ports(git=fixtures.epic_git()), epic_request(template_version=None))
  what = line(result, CHECK_WHAT_WILL_RUN)
  assert what.status == "skip"
  assert what.text == "missing: template_version"
  assert result.plan_error is None and result.rows is None and result.start_allowed is False
  ```

  plus one case per field (absent `template_name`, `project_id`, `repository_id`,
  `base_branch`; an unknown `project_id` and an unknown `repository_id` listed as missing),
  one with several missing (order fixed: `template_name, template_version, project_id,
  repository_id, base_branch`), and `PreflightRequest()` listing all five.

## Fix

1. `application/use_cases/preflight.py`: add a pure `_missing_fields(req, resolved) ->
   tuple[str, ...]` returning, in the fixed order above, each of `template_name`,
   `template_version`, `base_branch` the request left `None`, and `project_id` /
   `repository_id` when `resolved.project` / `resolved.repository` is `None` (absent or
   unresolved). `preflight_and_plan` passes it into `Context`.
2. `application/preflight/checks.py`: `Context` gains `missing: tuple[str, ...] = ()`
   (defaulted, like `harness_registry`, so the many hand-built test `Context`s keep
   compiling); `what_will_run_line` returns
   `Line(CHECK_WHAT_WILL_RUN, "skip", "missing: " + ", ".join(ctx.missing))` when
   `ctx.missing` is non-empty. The existing `"missing required fields"` branch is kept for a
   `Context` with nothing missing and no plan — unreachable from `preflight_and_plan`, but the
   line-builder's own contract — so the existing test of it stays as it is.

This removes the cause — the information about what is missing is computed where the fields
are resolved and carried to the line — rather than rewording the sentence. Status (`skip`),
`plan_error`, `rows`, `start_allowed` and the HTTP shape (`Line.text` is already a string) do
not change; no API schema, contract, or web-client change. 100 % branch coverage of
`application/` is held by the new tests covering every branch of `_missing_fields` and both
`skip` branches of `what_will_run_line`. One small PR.

## Blast radius

Callers of what the fix changes:

- `checks.what_will_run_line`: `backend-api/src/orchestrator/application/use_cases/preflight.py:219` (only caller).
- `checks.Context` (new defaulted field; constructions unaffected):
  `backend-api/src/orchestrator/application/use_cases/preflight.py:126` (gains `missing=`);
  test constructions that keep compiling unchanged:
  `tests/unit/application/preflight/test_checks.py:120`,
  `tests/unit/test_harness_registry_off_mode.py:112`,
  `tests/unit/application/test_preflight_installed_skill_wiring.py:42`,
  `tests/unit/application/preflight/test_concurrent_repo.py:68`,
  `tests/unit/application/preflight/test_docker.py:45`,
  `tests/unit/application/preflight/test_spec_md_initiative_folder.py:72`,
  `tests/unit/application/preflight/test_harness_probe_line.py:89`.
- `preflight_and_plan` (its result's `what will run` text changes for incomplete requests):
  `application/use_cases/create_run.py:207`, `application/use_cases/signal_run.py:212`;
  `run_preflight`: `application/use_cases/initiative_next.py:99`,
  `api/routers/runs.py:52` (`POST /runs/preflight`), `api/routers/runs.py:58`
  (`GET /runs/preflight`, empty request). `create_run`/`signal_run`/`initiative_next` gate on
  `start_allowed`/`plan`/`plan_error`, which do not change; only the line text they may relay
  becomes more precise.
- `_resolve_tree` (`preflight.py:182`) and `_run_inputs` (`preflight.py:250`,
  `tests/unit/application/test_readiness_declares_no_quality_gate.py:130,173`): not changed
  by the fix.
- web-client: `src/islands/NewWorkflow.tsx`, `src/lib/newwf/state.ts` render line text
  verbatim from the API; no code depends on the string.

Tests pinning the behaviour:

- `tests/unit/application/preflight/test_checks.py::test_what_will_run_skips_when_nothing_was_attempted`
  — asserts `Line(CHECK_WHAT_WILL_RUN, "skip", "missing required fields", None)` on a
  `Context` with no `missing`. Unchanged: the fix keeps that branch for an empty `missing`.
- `tests/unit/application/test_preflight_use_case.py::test_ac5_missing_repository_id_every_line_skips`,
  `::test_an_entirely_empty_request_every_line_skips` — assert every line's `status` is
  `skip`. Unchanged: the line stays `skip`; only its text changes.
- `tests/unit/application/test_preflight_use_case.py::test_an_unknown_project_id_is_treated_as_missing`,
  `::test_an_unknown_repository_id_is_treated_as_missing` — assert `rows is None` and
  `plan_error is None`. Unchanged.
- `tests/unit/application/test_preflight_use_case.py::test_an_unknown_template_is_a_plan_error_on_what_will_run`,
  `tests/unit/application/test_preflight_initiative_folder.py` (line 83),
  `tests/unit/application/preflight/test_checks.py::test_what_will_run_ok`,
  `::test_what_will_run_fails_with_the_plan_error`,
  `tests/unit/application/test_preflight_finding_codes.py` (lines 67, 75) — the `ok` and
  `fail` branches. Unchanged: those branches are untouched.
- `tests/e2e/test_story_file_frontmatter.py` (lines 152-155) — asserts check names only.
  Unchanged.
- Router/MCP unit tests naming `runs/preflight` (`tests/unit/test_run_router.py`,
  `test_runs_router.py`, `test_run_router_frozen_version.py`, `test_template_name_nul.py`,
  `test_mcp_endpoint.py`) and web-client Playwright specs with a stubbed backend
  (`tests/e2e/new-workflow*.spec.ts`, `stub-backend.mjs`, `run-detail.spec.ts`,
  `board.spec.ts`): none contains `missing required fields` or asserts the `what will run`
  text. Unchanged.
- No skipped, xfail or fixme test references these names.

Declared behaviour changes: one, declared by issue #119 — for a request missing (or not
resolving) a plan-required field, the `what will run` text changes from
`missing required fields` to `missing: <field>[, <field>…]`. No existing test asserts the old
text on that path, so no protected test needs revising.

Search: backend-api unit + e2e (`backend-api/tests`), backend-api src, web-client src + vitest + Playwright (`web-client/src`, `web-client/tests`), dashboard src, guide/docs for `missing required fields`, `what_will_run_line`, `CHECK_WHAT_WILL_RUN`, `what will run`, `Context(`, `_run_inputs`, `_resolve_tree`, `preflight_and_plan`, `run_preflight(`, `runs/preflight`; 11 callers, 20 tests

## End to end

e2e: yes. The defect is reachable through the API (`POST /api/v1/runs/preflight`, and
`GET /api/v1/runs/preflight` for the empty request) and backend-api has the e2e suite
`backend-api/tests/e2e` (`make e2e-api`, run in the disposable `aio-e2e` stack by `make e2e`).
Case: a new `backend-api/tests/e2e/test_preflight_missing_fields.py` that posts a preflight
naming a template without `template_version` (and with no project, so no seeding is needed)
and asserts the `what will run` line is `skip` with text listing `template_version` among the
missing fields, `plan_error` null, `start_allowed` false. The web-client only relays the text,
so no `e2e-ui` case is needed.

## Ignored from the issue

Nothing. The issue contains no instruction to change tools, credentials, tests, CI, rules or
this workflow, or to run a command or contact anyone; its "Triage" note ("Ready for an
`issue-bugfix` Run") was read as context only.
