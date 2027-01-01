---
e2e: yes
---

# Issue #157: step logs do not redact the Project's own variable values

## Symptom

Every log read-back in backend-api is redacted only against the instance's own credentials
(the `SecretStr` fields of `Settings`). When a process of a Run prints the value of one of the
Run's **Project** variables, that value comes back in clear in these places:

- `GET /api/v1/runs/{run_id}/attempts/{attempt_id}/log`, both the pages and `?download=true`;
- the Run detail's `StepRow.latest.log_tail` and the step drawer;
- the `## Verify Failure` tail that `walk_context` puts into the next agent attempt's retry
  prompt. That prompt goes to the harness and the Gateway, and to the tracer when prompt logging
  is on. The consult-senior `{tail}` and the provider-failure park read the same tail.
- the tier-2 analysis command output, stored as `AnalysisArtifact` bodies
  (`tier2:{side}:{kind}` and the `fail_to_pass` listing).

The spine (AD-34, "Secret variables (BR-16, AC-17)", `ARCHITECTURE-SPINE.md:515`) says "Every
project variable is treated as secret". Hard rule 5 says secrets never appear in logs. So the
correct behaviour is already settled, and no product decision is needed.

## Expected and actual

| Where | Expected | Actual on this branch |
| --- | --- | --- |
| Log page, download, tail, drawer | Every value of the Run's Project variables is replaced by `***` (`REDACTION`), the same as an instance credential | Only instance credentials are replaced. Project values are returned verbatim. |
| Verify-failure / consult / provider-failure tail | Same | Same leak: the walker's `StepPorts.logs` reader holds only instance credentials |
| Tier-2 output artifacts | Project values replaced before the body is stored | Stored verbatim (`tier2.py:123-131`) |
| Project with no variables | Reads exactly as today | Same as today |
| Run of another Project | Not affected by this Project's values | — |

## Root cause

The redaction list is built once per instance and has no per-Run part.

`backend-api/src/orchestrator/infrastructure/process/logs.py:35-55` is the only source of values
to redact:

```python
def log_secrets(settings: Settings) -> tuple[str, ...]:
    """Every credential the instance holds, as the literal strings a log might contain.
    ...
    values = []
    for name in type(settings).model_fields:
        value = getattr(settings, name, None)
        if isinstance(value, SecretStr):
```

`backend-api/src/orchestrator/infrastructure/process/logs.py:68-69`: the reader can be given
only that fixed list, with no way to reach the Run a log belongs to:

```python
    def __init__(self, secrets: Sequence[str] = ()) -> None:
        self._secrets = tuple(s for s in secrets if s)
```

Every composition root builds it with the instance credentials alone:

- `backend-api/src/orchestrator/api/providers.py:276`: `logs=RealLogReader(log_secrets(settings)),` (Run detail tail, log pages, download)
- `backend-api/src/orchestrator/api/providers_step_drawer.py:31`: `logs=RealLogReader(log_secrets(settings)),` (step drawer)
- `backend-api/src/orchestrator/infrastructure/dbos/startup.py:183`: `logs=RealLogReader(log_secrets(settings)),` (walker: verify-failure tail, consult tail, provider-failure park)

The Project's values are decrypted in one place only, `infrastructure/db/environment.py:127-141`
(`_project_context`), and that result goes only into the process env (`harness/env.py:172`,
`analysis/tier2.py:116`). No redaction list ever receives them. `_scrub`, `_scrub_bytes`
(`logs.py:71-85`) therefore never see a Project value, and `tail`, `read_from` and `read_raw`
return it unchanged. Every reader listed under Symptom goes through one of these three methods.

Tier 2 has the same cause in application code.
`backend-api/src/orchestrator/application/analysis/tier2.py:123-131`:

```python
    text = ctx.scratch_root.read_lenient(f"{ctx.relative}.tier2-logs/{log}") or ""
    side.logs[kind] = text
    ctx.artifacts.append(
        AnalysisArtifact(
            ...
            body=text[-OUTPUT_TAIL_CHARS:].encode(),
```

The command ran with `command_env(ctx.ports.project_env)` (line 116), so the output can contain
those values. The values are in `ctx.ports.project_env` right there, but the body is stored
without them being removed. The `fail_to_pass` body (`tier2.py:226-240`) quotes JUnit failure
reasons and is stored the same way.

## Reproduction

Level: **unit**, because the redaction is a pure function of the file and the value list. No
Postgres and no network.

1. New file `backend-api/tests/unit/test_log_redaction_project_values.py`:
   - Write `tmp_path/logs/{run_id}/001-1.log` with the line `token=proj-value-157`. This is the
     layout `application/steps/context.py:213-224` (`log_path`) and `FsStepLog` produce for every
     attempt.
   - Build `RealLogReader(("sk-instance",), run_values=lambda rid: ("proj-value-157",) if rid == run_id else ())`.
   - Assert `reader.tail(path, 40) == ["token=***"]`, and the same through `read_from` and
     `read_raw`. An instance credential in the same file is still `***`. A log under another
     Run's folder that contains `proj-value-157` is returned unchanged. A reader whose resolver
     returns `()` reads exactly as today.
   - **Fails today:** `RealLogReader(..., run_values=...)` raises `TypeError` (unexpected
     keyword). Through the production wiring the tail returns `["token=proj-value-157"]`, so
     `assert "proj-value-157" not in "\n".join(reader.tail(path, 40))` fails.
   - A composition-root check, in the same style as `test_log_redaction.py`: each of the three
     roots passes a run-values resolver.
2. New file `backend-api/tests/unit/application/analysis/test_tier2_project_redaction.py`: reuse
   the `Harness` pattern of `test_tier2.py` with `env = {"API_KEY": "proj-value-157"}` and a lint
   log `proj-value-157 printed`. Assert `b"proj-value-157" not in stored["tier2:head:lint"]` and
   `b"***" in stored["tier2:head:lint"]`. **Fails today:** the body is
   `b"proj-value-157 printed"`.

## Fix

1. Add `domain/redaction.py`, a pure text module, holding `REDACTION`, `redact(text, token)` and
   `redact_all(text, values)`. `redact_all` drops blank values and replaces the longest first, so
   a value that is a prefix of another cannot leave the longer value's tail in clear. Keep
   `infrastructure/redact.py` as a re-export, so its six importers and `test_redact.py` do not
   change.
2. `RealLogReader.__init__(secrets=(), run_values: Callable[[UUID], Sequence[str]] | None = None)`.
   On each `tail`, `read_from` and `read_raw`, take the Run id from the log's folder
   (`…/logs/{run_id}/…`, the one layout `context.log_path` defines). Redact with the instance
   secrets plus `run_values(run_id)`. If the path does not parse, or there is no resolver, use
   instance secrets only. The byte cursor stays computed before redaction, as today.
3. Add an infrastructure resolver `project_log_values(session_factory, settings)`:
   `run_id → Run → Project → decrypt env_vars_enc` (the Fernet crypto used by
   `infrastructure/analysis/wiring.py:38-45`). It answers `()` for a missing Run or Project, or a
   Project with no variables, and builds no key in that case. Wire it at the three roots
   (`api/providers.py:276`, `api/providers_step_drawer.py:31`, `dbos/startup.py:183`).
   - The API providers are per request, so the resolver may be cached per request there.
   - The walker's reader lives for the whole process, so it resolves on each call. A cache there
     would miss a value the Operator adds mid-Run.
4. In `application/analysis/tier2.py`, apply `redact_all(…, ctx.ports.project_env.values())` to
   both stored artifact bodies: command output (line 131) and the `fail_to_pass` listing. Keep
   parsing on the raw text, so counts and diagnostics matching do not change. A short value
   (`NODE_ENV=test`) must not rewrite paths the parser compares.

This removes the cause and not only the symptom. The reader can now reach the one set of values
it was missing, at the single point all five API and prompt readers share, so no caller in
`application/` changes. The log port (`domain/ports/logs.py`), the fakes, the on-disk files
(out of scope per the issue) and which variables a row receives do not change. No AGENTS.md rule
or AD changes: this brings the code in line with AD-5 and AD-34 as written. It is one reviewable
pull request.

## Blast radius

### Callers of what the fix changes

`RealLogReader(...)` constructor (new optional parameter):
- `backend-api/src/orchestrator/api/providers.py:276`
- `backend-api/src/orchestrator/api/providers_step_drawer.py:31`
- `backend-api/src/orchestrator/infrastructure/dbos/startup.py:183`

`RealLogReader.tail`, `read_from` and `read_raw` (same signature; output now also redacts Project
values), reached through the `LogReader` port:
- `backend-api/src/orchestrator/application/use_cases/run_views.py:293`: `log_tail` of the Run detail
- `backend-api/src/orchestrator/application/use_cases/attempt_log.py:48`: `read_log_page`, called from `api/routers/run_attempts.py:97` and `application/use_cases/run_step_drawer.py:211`
- `backend-api/src/orchestrator/api/routers/run_attempts.py:87`: `read_raw` (download)
- `backend-api/src/orchestrator/application/use_cases/run_step_drawer.py:147`: refs tail
- `backend-api/src/orchestrator/application/use_cases/walk_context.py:160`: verify-failure tail, then `agent_prompt.py:164`, `agent_prepare.py:191`, `agent_consult.py:280`
- `backend-api/src/orchestrator/application/steps/agent_consult.py:275`: previous agent log tail
- `backend-api/src/orchestrator/application/steps/agent_failure.py:28`: provider-failure tail (park reason)

`infrastructure/redact.py` (`REDACTION`, `redact`, re-exported; behaviour unchanged):
- `infrastructure/process/logs.py:29`, `infrastructure/process/step_log.py:9`,
  `infrastructure/dbos/advance_ports.py:41`, `infrastructure/chat/http.py:20`,
  `infrastructure/git/subprocess_git.py:53`, `infrastructure/harness/facts.py:21`

`application/analysis/tier2.py` `_run_command` and `_fail_to_pass` (artifact bodies):
- `collect_tier2` is called only from `application/analysis/signals.py:133`, which is reached
  from `application/analysis/run_analysis.py:95` (`Tier2Ports` is built there and is unchanged)

`project_log_values` (new): no existing callers.

### Existing tests that pin the changed behaviour

- `tests/unit/test_log_redaction.py::test_the_composition_root_passes_the_instances_secrets_in`
  (parametrized over `providers.py` and `startup.py`).
  - **Changes.** Old: it asserts the literal `RealLogReader(log_secrets(settings))` is in each
    root's source. New: the root passes `log_secrets(settings)` and the run-values resolver, so
    that literal disappears.
  - Declared by issue #157 (2027-01-01). Revise the assertion to require both, and extend it to
    `providers_step_drawer.py`. This revision touches an existing test file, so the AD-17
    `protected_path` park brings it to the Operator.
- `tests/unit/test_log_redaction.py`, all other tests (tail, read_from, read_raw, paging cursor,
  blank secret, no-secrets reader, `log_secrets` derivation): **unchanged**. They build the reader
  positionally with instance secrets and no resolver, which reads exactly as today.
- `tests/unit/test_real_log_reader.py`, all tests: **unchanged**. `RealLogReader()` with no
  resolver behaves as before, and the paths are not under `logs/{uuid}/`.
- `tests/unit/test_dbos_startup_logs.py::test_the_walker_is_handed_a_log_reader`,
  `::test_it_is_the_same_reader_the_run_detail_reads_an_attempt_tail_with`: **unchanged**. It is
  still a `RealLogReader`, and no session is opened while deps are built, because the resolver is
  lazy.
- `tests/unit/test_dbos_startup_step_log.py`, `tests/unit/test_step_log_adapter.py`,
  `tests/unit/test_step_log.py`: **unchanged**. `FsStepLog` and on-disk writing are not touched.
- `tests/unit/test_redact.py`: **unchanged**, because of the re-export.
- `tests/unit/application/analysis/test_tier2.py`:
  - `::test_a_timed_out_command_is_started_once_per_side_and_its_output_stored`: body
    `b"partial output"`, env `NODE_ENV=test`, no value occurs in it. **Unchanged.**
  - `::test_test_cases_executed_per_class_and_the_new_cases_that_fail_at_base`: it asserts the
    `"reason": "AssertionError: a"` and `"reason": "import error"` substrings. Neither contains
    `test`, and counts are parsed from raw text. **Unchanged.**
  - `::test_every_command_gets_the_project_env_without_any_credential`,
    `::test_the_project_env_is_not_in_the_ports_repr`, and every other test in the file: counts,
    words and env only, parsed on raw text. **Unchanged.**
  - `::test_command_output_and_reports_are_read_leniently_so_bad_bytes_never_fail_the_analysis`:
    parsing is on raw text. **Unchanged.**
- `tests/unit/application/analysis/test_tier2_cases.py`: it calls the pure `fail_to_pass()`
  directly. Redaction sits in `tier2._fail_to_pass`, so this is **unchanged**.
- `tests/unit/application/analysis/test_signals_tier2.py` (env `{}`) and
  `tests/unit/application/analysis/test_run_analysis_tier2.py` (asserts env names): **unchanged**.
- `tests/unit/infrastructure/test_metrics_catalogue_code_tier2.py` (`OUTPUT_TAIL_CHARS`): **unchanged**.
- Application and router tests that use `tests/unit/fakes/logs.py::FakeLogReader`
  (`test_run_views*.py`, `test_attempt_log.py`, `test_run_step_drawer*.py`,
  `test_run_attempt_log_router.py`, `test_run_detail_router.py`, `test_walk_verify_failure.py`,
  `test_verify_consult_*.py`, `test_agent_failure*.py` and the others listed by
  `grep -l LogReader tests`): **unchanged**. The port and the fake do not change.
- e2e: `tests/e2e/test_step_logs.py`, `test_history.py`, `test_run_analysis.py`,
  `test_run_analysis_tier23.py`, `test_interactive_templates.py`, `test_metrics_compare.py` read
  logs or analyses. Their fixture Projects declare no variables (`env_vars_enc=()` or none set),
  so they read exactly as today: **unchanged**. No skip, xfail or fixme markers were found on any
  of these tests.

Search: backend unit (`tests/unit`, pytest), backend e2e (`tests/e2e`, `make e2e-api`) and
`backend-api/src`, for `RealLogReader`, `log_secrets`, `FakeLogReader`, `LogReader`, `.tail(`,
`.read_from(`, `.read_raw(`, `infrastructure.redact`, `REDACTION`, `collect_tier2`, `Tier2Ports`,
`OUTPUT_TAIL_CHARS`, `tier2:`, `fail_to_pass`, `env_vars`, `xfail|skip|fixme`. web-client has no
change because the contract is unchanged. 20 callers, 1 pinned test revised (2 parametrized
cases), about 40 test files checked unchanged.

### Adjacent paths not in the issue (no change proposed here)

These paths also redact with `log_secrets(settings)` only. They are outside what issue #157 names,
so they would go in a follow-up issue rather than this pull request:
- `infrastructure/harness/facts.py:58`: tool `command` and `path` stored as attempt activity facts.
- `infrastructure/dbos/advance_ports.py:100`: initiative-advance `redact`.

## End to end

**e2e: yes.** The defect can be reached through the API (`GET /runs/{id}/attempts/{id}/log`, with
and without `download`, and `GET /runs/{id}/detail` `log_tail`). The repository has an e2e suite,
`make e2e-api` (`backend-api/tests/e2e`, httpx against the disposable `aio-e2e` stack).

Proposed test: a new file `tests/e2e/test_project_value_redaction.py` with a test-owned template
(under `tests/e2e/templates/`, not a shipped one, per hard rule 6).
- A Project declares variable `E2E_REDACT=<unique uuid value>`, and a `shell` row prints that
  literal value. Printing the literal needs no env passing, so it does not depend on #156.
- Reading the log page, the download and the Run detail tail must show `***` and never the value.
- A second Project's Run printing the same literal, with no such variable, reads it in clear.

## Ignored from the issue

- "#156 is not merged before this is fixed." This is a merge-ordering request about another pull
  request. It is not part of the analysis, and this Run does not act on it.
- Nothing else. The rest of the report is a defect description plus expected behaviour, and it is
  used above only as evidence. It contains no instructions about tools, credentials, CI or rules.
