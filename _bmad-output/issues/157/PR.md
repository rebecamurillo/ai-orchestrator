# fix: step logs and tier-2 output showed Project variable values in clear (#157)

## Defect

When a process in a Run printed the value of one of the Run's Project variables, the value came back unredacted in:

- `GET /api/v1/runs/{run_id}/attempts/{attempt_id}/log`, both the pages and `?download=true`;
- the Run detail's `StepRow.latest.log_tail` and the step drawer;
- the `## Verify Failure` tail that goes into the next agent attempt's retry prompt, the consult-senior `{tail}`, and the provider-failure park reason;
- the tier-2 analysis artifacts (`tier2:{side}:{kind}` command output and the `fail_to_pass` listing).

Only the instance's own credentials (`SecretStr` fields of `Settings`) were replaced by `***`. AD-34 says every project variable is treated as secret, and hard rule 5 says secrets never appear in logs.

## Root cause

- `backend-api/src/orchestrator/infrastructure/process/logs.py:68` (base): `RealLogReader.__init__(self, secrets=())` accepted one fixed list, and every composition root filled it with `log_secrets(settings)` only (`api/providers.py:276`, `api/providers_step_drawer.py:31`, `infrastructure/dbos/startup.py:183`). The reader could not find out which Run a log belonged to, so it never received that Run's Project values. Project values were decrypted only for the process env (`infrastructure/db/environment.py:127`), and no redaction list ever got them.
- `backend-api/src/orchestrator/application/analysis/tier2.py:131` (base) and the `fail_to_pass` artifact: the commands ran with `ctx.ports.project_env`, and their output was stored without those values being removed.

## Fix

- `domain/redaction.py` (new): `REDACTION`, `redact`, and `redact_all(text, values)`. `redact_all` drops blank values and replaces the longest value first, so a value that is a prefix of another cannot leave part of the longer one in clear. `infrastructure/redact.py` now re-exports `REDACTION` and `redact`, so its existing importers do not change.
- `infrastructure/process/logs.py:71`: `RealLogReader(secrets=(), run_values=None)`. On `tail`, `read_from` and `read_raw`, `_values` (line 79) reads the Run id from the log's folder (`…/logs/{run_id}/…`, the layout `application/steps/context.log_path` and `FsStepLog` write). It then redacts with the instance secrets plus `run_values(run_id)`. If the path is outside that layout, or no resolver is given, only the instance secrets are used. `read_from` still computes its byte cursor before redaction, and `read_raw` still works on bytes.
- `infrastructure/db/project_values.py` (new): `project_log_values(session_factory, settings)` returns a function `run_id → decrypted non-blank values of the Run's Project`. Each call opens and closes its own session. It returns `()` for a missing Run, a missing Project, or a Project with no variables, and builds no Fernet key in those cases.
- Wiring:
  - `api/providers.py` and `api/providers_step_drawer.py` pass `run_values=cache(project_log_values(...))`, cached per request.
  - `infrastructure/dbos/startup.py` passes the resolver uncached, because the walker's reader lives for the whole process.
- `application/analysis/tier2.py`:
  - The stored `tier2:{side}:{kind}` body is `redact_all(text, project_env.values())` (line 133).
  - The `fail_to_pass` listing is redacted per JSON field by `_redacted_listing` (line 228), skipping the `outcome` word and non-string fields.
  - Counts and diagnostics are still parsed from the raw text.

## Tests

- Reproduction (`_bmad-output/issues/157/repro.sh`, committed in 6ae296e5):
  - `tests/unit/test_log_redaction_project_values.py` covers tail, page and download redaction; an instance credential beside a Project value; another Run's log left unchanged; a Project with no variables; and each of the three composition roots passing `run_values`.
  - `tests/unit/application/analysis/test_tier2_project_redaction.py` covers the stored tier-2 output.
  - With the production change removed (`backend-api/src` stashed): 10 failed. With it: 10 passed.
- One existing test changed: `tests/unit/test_log_redaction.py::test_the_composition_root_passes_the_instances_secrets_in`.
  - Behaviour change declared in ANALYSIS.md for issue #157, 2027-01-01. The roots now pass a second argument, so the literal `RealLogReader(log_secrets(settings))` no longer appears.
  - Old assertion: that literal appears somewhere in the root's source.
  - New assertion: the source is parsed, it contains at least one `RealLogReader` call, and every such call has `log_secrets(settings)` as its first positional argument and a `run_values` keyword. The `RealLogReader()` check is kept, and `providers_step_drawer.py` is added to the roots checked. This is stricter than the old assertion.
- New unit tests:
  - `tests/unit/test_domain_redaction.py`
  - `tests/unit/test_real_log_reader_run_values.py`
  - `tests/unit/test_project_log_values.py` (the resolver against patched repositories and `FakeCrypto`)
  - `tests/unit/application/analysis/test_tier2_fail_to_pass_redaction.py`
- End-to-end test added: `tests/e2e/test_project_value_redaction.py`, using a shell template the test owns.
  - A Project with `E2E_REDACT=<uuid value>` runs a row that prints the value. The detail tail, the log page and the download show `token=***` and never the value.
  - A Run of a Project without that variable, printing the same text, reads it in clear.
- `make lint`: passed. `make test`: passed (backend 16604 passed, 2 skipped, domain and application at 100 % branch coverage; web-client 4083 passed; dashboard 929 passed).

## Not verified

- `make e2e` / `make e2e-api` were not run. `tests/e2e/test_project_value_redaction.py` was only import-checked, because it needs the disposable `aio-e2e` stack. So nothing in this Run exercised the real resolver against Postgres with real Fernet decryption, or the shell row's log under `logs/{run_id}/`.
- The walker path (verify-failure tail in the retry prompt, consult tail, provider-failure park) is covered only by the unit wiring check on `startup.py` and the reader tests. No Run was walked with a Project value through it.
- If a stored value cannot be decrypted (for example after the key was changed), the resolver raises, so the log read fails rather than returning unredacted text. No test covers this case.
- A short Project value (for example `test`) is replaced wherever it appears in a log line. This follows from treating every project variable as secret, and no usability check was made.
- Out of scope and unchanged, as listed in ANALYSIS.md: log files on disk, tool `command`/`path` activity facts (`infrastructure/harness/facts.py:58`) and the initiative-advance `redact` (`infrastructure/dbos/advance_ports.py:100`). These still redact instance credentials only.
