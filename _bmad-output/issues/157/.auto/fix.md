---
status: done
---

## Auto Run Result

Status: done

Root cause confirmed as ANALYSIS.md states it. `RealLogReader` only ever received the instance's `log_secrets(settings)` and had no way to reach the Run a log belongs to. Tier 2 stored its command output and the `fail_to_pass` listing without removing `ctx.ports.project_env` values.

Files changed:
- backend-api/src/orchestrator/domain/redaction.py (new): `REDACTION`, `redact`, `redact_all` (drops blank values, replaces longest first)
- backend-api/src/orchestrator/infrastructure/redact.py: now re-exports the domain functions; its importers are unchanged
- backend-api/src/orchestrator/infrastructure/process/logs.py: `RealLogReader(secrets=(), run_values=None)`. It takes the Run id from `…/logs/{run_id}/…` and redacts with the instance secrets plus `run_values(run_id)` in `tail`, `read_from` and `read_raw`. The byte cursor is still computed before redaction.
- backend-api/src/orchestrator/infrastructure/db/project_values.py (new): `read_project_values` and `project_log_values(session_factory, settings)`. It answers `()` for a missing Run, a missing Project or a Project with no variables, and builds no key in those cases.
- backend-api/src/orchestrator/api/providers.py, api/providers_step_drawer.py: pass `run_values=cache(project_log_values(...))`, cached per request
- backend-api/src/orchestrator/infrastructure/dbos/startup.py: passes `run_values=project_log_values(...)`, uncached, so a value added mid-Run is redacted from the next read on
- backend-api/src/orchestrator/application/analysis/tier2.py: redacts the stored `tier2:{side}:{kind}` body. It also redacts the `fail_to_pass` listing field by field, skipping the `outcome` word and non-string fields. Parsing still runs on the raw text.
- backend-api/tests/unit/test_log_redaction.py: declared revision (issue #157, 2027-01-01) of `test_the_composition_root_passes_the_instances_secrets_in`. Each `RealLogReader` call must now pass `log_secrets(settings)` and `run_values`, the `RealLogReader()` check is kept, and `providers_step_drawer.py` is added to ROOTS.
- New unit tests: tests/unit/test_domain_redaction.py, tests/unit/test_project_log_values.py, tests/unit/test_real_log_reader_run_values.py, tests/unit/application/analysis/test_tier2_fail_to_pass_redaction.py
- New e2e regression test (ANALYSIS `e2e: yes`): backend-api/tests/e2e/test_project_value_redaction.py. It uses a shell template that the test owns. A Project with `E2E_REDACT` reads `***` in the detail tail, the log page and the download. Another Project's Run that prints the same text reads it in clear.

Commands run:
- `sh _bmad-output/issues/157/repro.sh`: passed (10 passed)
- `make lint`: passed (exit 0)
- `make test`: passed (exit 0). Backend: 16604 passed, 2 skipped, domain and application coverage 100 %. web-client: 4083 passed. dashboard: 929 passed.
- Not run: `make e2e` / `make e2e-api`. The new e2e test only went through an import check (`python -c "import tests.e2e.test_project_value_redaction"`: ok), because it needs the disposable aio-e2e stack.

repro.sh, repro-files.txt and the listed test files are unchanged from commit 6ae296e5.
