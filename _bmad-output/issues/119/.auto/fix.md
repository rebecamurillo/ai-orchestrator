---
status: done
---

## Auto Run Result

Status: done

Root cause as ANALYSIS.md names it: `preflight_and_plan` dropped which plan-required field was
absent or unresolved, so `what_will_run_line` could only write a constant sentence. The
missing fields are now computed where the request is resolved and carried on `Context`.

Files changed:

- `backend-api/src/orchestrator/application/use_cases/preflight.py` — new pure
  `_missing_fields(req, resolved)` (fixed order `template_name, template_version, project_id,
  repository_id, base_branch`; project/repository counted missing when they did not resolve),
  passed to `Context(missing=...)`.
- `backend-api/src/orchestrator/application/preflight/checks.py` — `Context.missing: tuple[str, ...] = ()`;
  `what_will_run_line` returns `skip · missing: <fields>` when it is non-empty. The
  `missing required fields` branch is kept for a `Context` with nothing missing (its existing
  test unchanged).
- `backend-api/tests/e2e/test_preflight_missing_fields.py` — new e2e regression case:
  `POST /runs/preflight` naming a template without a version, and `GET /runs/preflight`, assert
  the `what will run` line is `skip` naming the missing fields, `plan_error` null,
  `start_allowed` false.

No existing test was changed. repro.sh and the file it lists are untouched.

Commands:

- `sh _bmad-output/issues/119/repro.sh` — pass (9 passed; failed before the fix).
- `make lint` — pass (exit 0).
- `make test` — pass (backend 16363 passed, 2 skipped; web-client 4068 passed; dashboard 929
  passed; coverage thresholds held).
- `ruff check`, `ruff format --check`, `mypy` on the new e2e file — pass.
- `make e2e` — did not run the suite: the disposable `aio-e2e` backend-api container exited
  with code 127 (command not found) at start-up in this environment, before any test ran; the
  stack was torn down by the target's own trap. This happens before any application code is
  loaded, so it is an environment fault, not this change. The new e2e case still needs a run
  in CI or on a working stack.
