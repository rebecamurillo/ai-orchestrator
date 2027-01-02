# fix: agent-written verdicts, Story files and stop texts kept secrets (#170)

## Defect

After #162 and #169, several texts an agent writes were still stored or served with secrets in them:

- A `spec-gate` verdict (text and frontmatter fields) was stored in `attempt.verdict_text` /
  `verdict_fields` and forwarded to an initiative's owner Runs as their first turn, with the
  Run's Project values intact.
- A stop reason (`Blocking condition:`) and a session reply were redacted for the Project's
  values only. They kept any instance credential the harness process holds
  (`LITELLM_API_KEY`, the Langfuse keys).
- The Story file was stored whole in the append-only `trajectory.story_file` and returned by
  the trajectory export.
- The step detail's `## Auto Run Result` section and the by-epic Story diff
  (`GET /runs/{id}/files-by-epic/diff`) were served as the agent wrote them.

## Root cause

Redaction was added one reader at a time (#157, #162, #163, #169), and these paths never got
the call.

- `backend-api/src/orchestrator/application/steps/agent_failure.py:61` (`redacted`) copied only
  `reason` and `park.reason`. `agent_tail.py:196-201` attaches the verdict from
  `gate_verdict.routed_with_verdict` and then calls `redacted`, so the verdict passed through
  untouched. `apply_step_result.py:228` stored it, and `initiative_advance` forwarded it.
- Instance credentials are never reachable from a `StepContext`: the application layer only
  knows the Project's values. Nothing in the writers removed the credentials.
- `application/use_cases/record_trajectory.py` stored `_story_file(...)`, the committed file
  read from git, without redaction.
- `step_detail._extract_result`, `run_files_by_epic.story_diff` and
  `trajectory_export.prepare_export` returned their text with no redactor in their ports.

## Fix

- **Verdict:** `agent_failure.redacted` (`agent_failure.py:61-80`) also copies `verdict`. Its
  `text` goes through `redact_all`. Its `fields` go through the new
  `domain/redaction.redact_tree`, which redacts every string including mapping keys. The
  stored `verdict_text`/`verdict_fields`, and everything forwarded from them, are clean where
  the verdict is made.
- **Instance credentials at write:** the new `infrastructure/db/secret_scrub.py` registers a
  `before_flush` hook on the session factory. `create_session_factory(engine, secrets)` installs
  it, and `main()` passes `log_secrets(settings)`, which is every `SecretStr` in `Settings`. On
  each flush the hook removes the forms of those values from the following columns, on new and
  dirty rows:
  - `run.park_reason`
  - `step_run.reason`
  - the attempt's `output_ref`, `reply`, `verdict_text` and `verdict_fields`
  - `trajectory.story_file`

  It writes a column only when the column changes. The application layer never holds the
  credentials. Every affected repository writes through ORM row attributes, so the hook sees
  each write.
- **Trajectory Story file at write:** `record_trajectory` takes an optional
  `run_values: Callable[[UUID], Sequence[str]]` and stores `story_file` with every form of the
  Run's Project values redacted. The parameter comes through the new `WriterPorts.run_values`,
  which `open_writer_ports` fills and `dbos/startup.walker_deps` wires from
  `project_log_values`.
- **Read-only readers at read:** a new `TextRedactor` type, `(run_id, text) -> text`, is added.
  `api/providers_base.text_redactor` builds it from `RealLogReader.redact` (new,
  `infrastructure/process/logs.py:106`). It redacts the instance credentials and the Run's
  current Project values, and resolves its adapters on the first text. It is plugged into:
  - `RunViewPorts.redact`, used by the step detail's `result`
  - `FilesByEpicPorts.redact`, used by `story_diff`
  - `TrajectoryExportPorts.redact`, used by `prepare_export`, which also covers rows stored
    before this change

  Each port defaults to `None` (no redaction), so existing constructions keep their behaviour.
- **Editor route, unchanged by decision** (lead for the Operator, 2027-01-02):
  `GET`/`PUT /runs/{id}/files` serves and saves the worktree file as it is. A redacted read
  would make a save commit the marker over the value.
- **`senior_answer` payload:** no code change. The Run detail publishes gate records through
  `GateRecordOut`, which carries only the payload's `mode`, and `senior_answer` is not a park
  kind, so it is never the alert payload. A new test pins that.
- **Guide:** `guide/projects.md` lists the spec-gate verdict and the trajectory's Story file
  among the texts redacted at write and mentions the instance credentials. It also says the
  step detail result, the Story diff and the trajectory export are redacted at read, while the
  file editor shows and saves the file as it is.

## Tests

- Reproduction: `_bmad-output/issues/170/repro.sh` runs
  `backend-api/tests/unit/application/steps/test_agent_tail_verdict_redaction.py`.
  - With the production change to `agent_failure.py` and `domain/redaction.py` set aside, it
    failed: `test_the_verdict_text_carries_no_project_value` and
    `test_the_verdict_fields_carry_no_project_value` failed, and the control test passed.
  - With the change it passes (3 passed).
- New unit tests (no Postgres, no network):
  - `tests/unit/test_secret_scrub.py`: the flush hook removes a credential from every scrubbed
    column, nested JSON keys included. A factory with no secrets stores the text as it is, a
    clean column is not rewritten, every scrubbed column exists on its row, and `main()` passes
    `log_secrets(settings)`.
  - `tests/unit/test_text_redactor.py`: `RealLogReader.redact` and the lazy API redactor.
  - `tests/unit/test_domain_redaction_tree.py`
  - `tests/unit/application/test_record_trajectory_story_redaction.py`
  - `tests/unit/application/test_read_only_readers_redaction.py`: the step detail result,
    `story_diff`, and `prepare_export` over a row stored before the fix.
  - `tests/unit/test_run_detail_senior_answer_payload.py`
- End-to-end case: `backend-api/tests/e2e/test_trajectory_story_file_redaction.py`. The fake
  agent writes a Project value into the Story file, and the test asserts the trajectory export
  does not contain it.
- No existing test file was changed.
- `make lint` passes.
- `make test` passes:
  - backend: 16787 passed, 2 skipped; domain and application at 100 % branch coverage
  - web-client: 4083 passed
  - dashboard: 929 passed

## Not verified

- The new e2e case was not run. The earlier `make e2e` run stopped on three clone-check
  failures in untouched tests, caused by fixture repositories not visible to the stack's
  backend in that sandbox, before it reached this case. This review did not run `make e2e`,
  `make e2e-api` or `make durability`.
- The flush hook was exercised on an unbound session in unit tests, not against PostgreSQL.
  Columns written through Core `update()`/`insert()` statements would bypass it. None of the
  affected columns is written that way today, but no test guards that.
- The file editor route, `GET`/`PUT /runs/{id}/files`, and its `?diff=1` view still serve
  agent-written text as it is, by decision (2027-01-02).
- The `metrics.analyse` failure line, pull request notes, the Run summary and the retro file
  were not separately tested. The failure line is built from analysis output that has been
  redacted since #162, and the stored `step_run.reason` now also passes the credential scrub.
  The files reach the API only through the editor route (unchanged) and the Story diff (now
  redacted).
- If a Project value cannot be decrypted while the trajectory is being recorded, the
  `run_values` read raises `DecryptionError` inside `apply_step_result` instead of storing
  unredacted text. No test covers that path.
- Text stored before this change (park reasons, replies, verdicts, trajectory rows) is not
  rewritten. Only the trajectory export redacts old rows, at read.
