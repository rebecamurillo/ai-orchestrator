---
status: done
---

## Auto Run Result

Status: done

Issue #170 is fixed as ANALYSIS.md plans it, in one change (the lead's decision, 2027-01-02).

- **Item 2 (the reproduced defect):** `agent_failure.redacted` now also redacts the `verdict`
  (the text, plus every string in `fields`, keys included, through the new
  `domain/redaction.redact_tree`). `agent_tail._route` already calls it on the routed result,
  so the stored `verdict_text` and `verdict_fields`, and everything forwarded to owner Runs,
  are clean where they are made.
- **Item 1 (instance credentials):** new `infrastructure/db/secret_scrub.py`. It adds a
  `before_flush` hook on the session factory that `create_session_factory(engine, secrets)`
  builds. `main()` passes it `log_secrets(settings)`. On flush the hook removes the instance
  credentials from `run.park_reason`, `step_run.reason`, the attempt's `output_ref`, `reply`,
  `verdict_text` and `verdict_fields`, and `trajectory.story_file`, whichever repository set
  them. The application layer never holds the credentials.
- **Item 3, trajectory at write:** `record_trajectory` takes a `run_values` callable. It comes
  through the new `WriterPorts.run_values` and is wired in `dbos/startup.py` from
  `project_log_values`. The committed Story file is stored with every form of the Run's
  Project values redacted.
- **Item 3 / item 5, read-only readers:** a new `TextRedactor` type,
  `(run_id, text) -> text`, is built by the composition root. It uses `RealLogReader.redact`
  (instance credentials plus the Run's current Project values) through
  `api/providers_base.text_redactor`, which reads its adapters lazily, on the first text. Three
  readers now pass their text through it:
  - `step_detail._extract_result` (the `## Auto Run Result` section)
  - `story_diff` (`FilesByEpicPorts.redact`)
  - `prepare_export` (`TrajectoryExportPorts.redact`), which also covers rows stored before
    the fix

  Each defaults to no redactor, so existing constructions behave as before.
- **Editor route:** unchanged by decision. `GET`/`PUT /runs/{id}/files` still serves and
  saves the worktree file as it is, and the pull request's "Not verified" section should name
  it. `GET /runs/{id}/files?diff=1` (`RunFilesDiffPorts`) was also left as it is: ANALYSIS.md
  lists `test_run_files_diff.py` as unchanged.
- **Comment (`senior_answer` payload):** no code change was needed. The Run detail publishes
  records through `GateRecordOut`, which carries only the payload's `mode`. The alert's
  `payload` is the parking record's only, and `senior_answer` is not a park kind. A new test
  pins that the payload text is not served.
- **Item 5 (`metrics.analyse` failure line):** not separately tested. The line is built from
  analysis output that has been redacted since #162, and the stored `step_run.reason` now also
  goes through the instance-secret scrub.
- **Guide:** `guide/projects.md` now lists the spec-gate verdict and the trajectory's Story
  file among the texts redacted at write, adds the instance credentials, and says the
  read-only reads are redacted while the file editor shows the file as it is.

No existing test was changed. repro.sh, repro-files.txt and the file it lists are untouched.

### Files changed

- backend-api/src/orchestrator/domain/redaction.py (`redact_tree`, `TextRedactor`)
- backend-api/src/orchestrator/application/steps/agent_failure.py
- backend-api/src/orchestrator/application/use_cases/record_trajectory.py
- backend-api/src/orchestrator/application/use_cases/apply_step_result.py
- backend-api/src/orchestrator/application/use_cases/writers.py
- backend-api/src/orchestrator/application/use_cases/step_detail.py
- backend-api/src/orchestrator/application/use_cases/run_files_by_epic.py
- backend-api/src/orchestrator/application/use_cases/trajectory_export.py
- backend-api/src/orchestrator/application/use_cases/run_view_types.py
- backend-api/src/orchestrator/api/providers_base.py
- backend-api/src/orchestrator/api/providers.py
- backend-api/src/orchestrator/api/providers_run_files.py
- backend-api/src/orchestrator/api/providers_trajectories.py
- backend-api/src/orchestrator/api/routers/step_detail.py
- backend-api/src/orchestrator/infrastructure/db/secret_scrub.py (new)
- backend-api/src/orchestrator/infrastructure/db/session.py
- backend-api/src/orchestrator/infrastructure/db/writers.py
- backend-api/src/orchestrator/infrastructure/dbos/startup.py
- backend-api/src/orchestrator/infrastructure/process/logs.py (`RealLogReader.redact`)
- backend-api/src/orchestrator/main.py
- guide/projects.md
- New tests:
  - backend-api/tests/unit/test_secret_scrub.py
  - backend-api/tests/unit/test_text_redactor.py
  - backend-api/tests/unit/test_domain_redaction_tree.py
  - backend-api/tests/unit/test_run_detail_senior_answer_payload.py
  - backend-api/tests/unit/application/test_read_only_readers_redaction.py
  - backend-api/tests/unit/application/test_record_trajectory_story_redaction.py
  - backend-api/tests/e2e/test_trajectory_story_file_redaction.py (the e2e regression case)

### Commands

- `sh _bmad-output/issues/170/repro.sh`: **pass** (3 passed).
- `make lint`: **pass** (exit 0). This covers ruff, mypy, import-linter, eslint, prettier, tsc,
  test pairs, gen:api drift and the env contract.
- `make test`: **pass** (exit 0).
  - backend: 16787 passed, 2 skipped; domain and application at 100 % branch coverage
  - web-client: 4083 passed
  - dashboard: 929 passed
- `make e2e`: **fail, environment**. The run stopped at `--maxfail=3` after 76 passed, on three
  clone-check failures in tests this change does not touch:
  - `test_attach_catch_up.py::test_a_reused_attach_worktree_reads_what_was_pushed_to_its_branch_since`
  - `test_clone_check.py::test_a_reachable_repository_passes_every_line`
  - `test_clone_check.py::test_a_manifest_stating_another_version_reads_outdated`

  Each failed with `fatal: '/work/e2e-fixtures/…' does not appear to be a git repository`: the
  fixture bare repositories written from this sandbox were not visible to the stack's backend.
  The new e2e case uses the same fixture route and was not reached, so it is **not verified**
  here and needs a `make e2e` run on a machine where the e2e fixtures work. The disposable
  `aio-e2e` stack was removed by the target's own trap. No other service was touched.
