---
e2e: yes
---

# Issue #170 — agent-written text still stored or served as it is

Status of this analysis: **done**. The product decision it was blocked on (the Run files
editor route) was answered by the lead for the Operator, 2027-01-02: option (c). See
"Decision on the editor route" at the end.

## Symptom

After #162 and #169 a Run's Project values are redacted in step logs, the analysis output,
stop reasons, session replies and activity facts. Several agent-written texts are still stored
or served as they are:

1. A stop reason (`Blocking condition:` line) and a session reply (`reply.md`) are redacted for
   the Project's values only, never for the instance credentials the harness process holds
   (`LITELLM_API_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_PUBLIC_KEY`).
2. The spec-gate verdict (text and fields) is stored unredacted in `attempt.verdict_text` /
   `verdict_fields` and forwarded to the owner Runs of an initiative as their `first_turn`.
3. The Story file is stored whole in the append-only `trajectory.story_file` column (returned
   by the trajectory export) and served as it is by the Run files routes.
4. (Out of scope per the Operator's decision, 2027-01-02: a decryption failure stores a `failed`
   fact set.)
5. Unchecked places: the `metrics.analyse` failure line, the pull request notes, the Run
   summary, the retro file.
6. (Comment) the `senior_answer` gate record's `payload.text` is served by the Run detail.

## Expected and actual

Expected (Operator decision on the issue, 2027-01-02, as clarified by the lead the same day):
agent-written text that is stored or served carries none of the Run's Project values (AD-34)
and none of the instance credentials (AD-5, hard rule 5). Instance credentials are removed in
the infrastructure writers so the application layer never holds them; the verdict is redacted
where stored and forwarded; the Story file is redacted at write into `trajectory.story_file`;
the read-only readers of worktree files redact at read, as the log readers do since #162; the
editor route (`GET`/`PUT /runs/{id}/files`) serves and saves the file as it is in the worktree;
the `senior_answer` payload keeps its text in storage and the API redacts `text` when serving.

Actual: each path below stores/serves the agent's text verbatim, or redacts it for Project
values only.

## Root cause

The redaction of agent-written text was added per reader (#157, #162, #163, #169), each time at
the one place that produced a reason, and the places below were never given the call.

**Item 1 and item 2 — the route of an `agent` row.**
`backend-api/src/orchestrator/application/steps/agent_tail.py:196-201`:

```python
    routed = gate_verdict.routed_with_verdict(
        routed, ctx.row, path, require_workspace(ctx, ctx.cwd).read
    )
    condition = story.blocking_condition if story is not None else None
    values = agent_failure.project_values(ctx)
    return agent_failure.redacted(routed, values), agent_failure.redact_text(condition, values)
```

- `values` is `agent_failure.project_values(ctx)`
  (`application/steps/agent_failure.py:26-29`), which is `redaction_forms(run_env.project.env_vars.values())`
  — Project values only. The instance secrets (`infrastructure/process/logs.py:36`
  `log_secrets(settings)`) are not reachable from a `StepContext`, so a credential the agent
  writes into `Blocking condition:` is stored in `run.park_reason`
  (`infrastructure/db/repositories/runs.py:160`), `step_run.reason`
  (`infrastructure/db/repositories/step_runs.py:65`) and the attempt's `output_ref` as is.
- `agent_failure.redacted` (`application/steps/agent_failure.py:61-69`) copies only
  `reason` and `park.reason`:
  ```python
      return result.model_copy(update={"reason": redact_text(result.reason, values), "park": park})
  ```
  The `verdict` that `routed_with_verdict` attached one line earlier
  (`application/steps/gate_verdict.py:68-69`, `text = (body(story_text) or "")[:VERDICT_TEXT_MAX]`)
  passes through untouched, is written by `application/use_cases/apply_step_result.py:228`
  (`named |= {"verdict_word": v.word, "verdict_fields": dict(v.fields), "verdict_text": v.text}`),
  re-read by `application/use_cases/initiative_advance.py:106-110` and forwarded to owner Runs.

**Item 1 — the session reply.** `application/use_cases/session_turn.py:299-302`:

```python
    text = None if workspace.is_link(REPLY) else workspace.read_lenient(REPLY)
    if text is not None:
        text = redact_all(text, project_values(turn.ctx))
    return {"reply": session.capped(text)}
```

Project values only; stored as `attempt.reply` by `infrastructure/db/repositories/attempts.py:148`
with no instance-secret pass.

**Item 3 — the trajectory.** `application/use_cases/record_trajectory.py:132` stores
`story_file=_story_file(git, run, build_row, end_sha)`, and `_story_file` ends at line 246 with
`return git.read_file(dest, end_sha, matches[0]) or ""` — the committed file, unredacted, into an
append-only row (`infrastructure/db/repositories/trajectories.py:85`) that
`application/use_cases/trajectory_export.py` returns.

**Item 3 — the read-only readers.**
- `application/use_cases/step_detail.py:96` reads the Story file at `end_sha`
  (`content = git.read_file(worktree, end_sha, spec_path)`) and serves its `## Auto Run Result`
  section as it is.
- `application/use_cases/run_files_by_epic.py:225-230` (`story_diff`, served by
  `GET /runs/{id}/files-by-epic/diff`) returns `ports.history.diff_path(…)` — the unified diff of
  any changed path, agent-written lines included — as it is.
- `application/use_cases/trajectory_export.py:59` (`prepare_export`) returns the stored rows;
  rows written before the fix hold the raw `story_file`.
- The by-epic listing (`files_by_epic`) and the initiative detail (`auto_files`,
  `initiative_facts.step_word`) serve paths and a parsed status word only, no file text.

**The editor route** (`application/use_cases/run_files.py:296-309`, `_read`, served by
`GET /runs/{id}/files`, saved back by `PUT`) serves the worktree file as it is. By decision it
stays that way (see the end).

**Comment — `senior_answer` payload.** The record's display text is redacted since #169
(`domain/values.py:93-94`), the payload's `text` is kept for the resume
(`application/use_cases/apply_consult.py:103`) and returned by the Run detail with the record.

**Item 5 — checked here.**
- `metrics.analyse`: `application/steps/metrics_analyse.py:63-66` builds
  `FAILED.format(line=f"{failed.repository_path}: {_first_line(failed.output)}")` from the
  analysis output; the analysis output is already redacted since #162, so the line is derived
  from redacted text (to be confirmed by a test in the fix, not a leak found here).
- Pull request notes, the Run summary and the retro file are files the agent writes in the
  worktree. They reach the API through the editor route (unchanged by decision) and through
  the by-epic diff (`story_diff`), which the fix redacts at read.

## Reproduction

Lowest level: unit (no Postgres, no network), in new test files (hard rule 1: new files are free).

1. `backend-api/tests/unit/application/steps/test_agent_tail_verdict_redaction.py` — a
   `spec-gate` row whose step file body contains a Project value, routed `done` through
   `agent_tail._route` with a `run_env` carrying that value:
   `assert value not in result.verdict.text` (fails today: the body is stored whole) and the
   same for a value inside `result.verdict.fields`.
2. `backend-api/tests/unit/application/test_record_trajectory_story_redaction.py` — the fake
   `Git` returns a Story file holding a Project value; after `record_trajectory`,
   `assert value not in trajectories.rows[0].story_file` (fails today).
3. `backend-api/tests/unit/test_park_reason_instance_secret_redaction.py` — an infrastructure
   writer test: a `Run`/`StepRun`/`Attempt` whose `park_reason` / `reason` / `reply` contains a
   non-empty `Settings` `SecretStr` value, written through the writer the fix chooses;
   `assert secret not in stored` (fails today).
4. `backend-api/tests/unit/test_run_detail_senior_answer_payload.py` — a `senior_answer`
   record whose `payload.text` holds a Project value; the Run detail response's record payload
   must not contain it (fails today).
5. `backend-api/tests/unit/application/test_read_only_readers_redaction.py` — with a
   `run_values` answering a Project value: `step_detail._extract_result` over a Story file whose
   `## Auto Run Result` holds it, `story_diff` over a fake history whose diff holds it, and
   `prepare_export` over a stored trajectory row whose `story_file` holds it (a row written
   before the fix): `assert value not in …` for each (fails today).

## Fix

- **Item 2:** extend `agent_failure.redacted` (`application/steps/agent_failure.py:61`) to copy
  `verdict` with `text` and every string leaf of `fields` passed through `redact_all(…, values)`;
  `agent_tail._route` already calls it on the routed result, so the stored `verdict_text` and
  everything forwarded from it (`initiative_advance`, `initiative_gate_turns`) are clean at the
  source.
- **Item 1:** add an instance-secret pass in the infrastructure writers of stop reasons and
  replies — the SQLAlchemy repositories' row mappers for `run.park_reason`,
  `step_run.reason`, `attempt.output_ref`/`reply` (or one wrapper the composition root builds
  from `log_secrets(settings)` around those repositories, the way `advance_ports.scrub` does for
  the advance reason). The application layer never sees the secrets (Operator decision).
- **Item 3, trajectory (at write):** redact `_story_file`'s result in `record_trajectory.py:132`
  with the Run's Project values (a `run_values` callable injected by the composition root, as
  `infrastructure/db/project_values.project_log_values` already provides to facts and logs);
  instance secrets are removed by the trajectory writer
  (`infrastructure/db/repositories/trajectories.py:85`), in line with item 1.
- **Item 3 / item 5, read-only readers (at read, like the log readers since #162):** redact the
  text served by `step_detail._extract_result` (`application/use_cases/step_detail.py:96`),
  `story_diff` (`application/use_cases/run_files_by_epic.py:225`) and `prepare_export`
  (`application/use_cases/trajectory_export.py:59`, which also covers rows written before the
  fix) with the Run's current Project values plus the instance secrets, through a redactor port
  the composition root builds (the application layer never holds the instance secrets). The
  by-epic listing and the initiative detail serve no file text and are unchanged.
- **Editor route, unchanged by decision:** `GET`/`PUT /runs/{id}/files` (`run_files.py`)
  serves and saves the worktree file as it is. No refusal, no merge rule, no read-only view,
  no web-client change. The pull request's "Not verified" section names this route as a place
  that still serves agent-written text as it is, by decision.
- **Comment:** redact `payload.text` of `senior_answer` records in the Run detail mapping
  (the API schema layer), leaving the stored payload intact.
- **Guide:** in `guide/projects.md:141-145` (the paragraph on texts redacted once, when
  stored), add the spec-gate verdict and the trajectory's Story file to the texts redacted at
  write, and one or two sentences: the file editor shows a worktree file as it is; the
  trajectory and the read-only reads (step detail, Story diff, trajectory export) are redacted.

All of it lands in one pull request (lead's decision, 2027-01-02).

## Blast radius

Callers (by search):
- `gate_verdict.routed_with_verdict`: `application/steps/agent_tail.py:196`.
- `agent_failure.redacted`: `application/steps/agent_tail.py:201`.
- `agent_failure.project_values`: `application/steps/agent_tail.py:200`,
  `application/steps/agent_consult.py:132`, `:316`, `:377`,
  `application/use_cases/session_turn.py:301`, `application/steps/agent_failure.py:37`, `:52`.
- Verdict readers/writers: `application/use_cases/apply_step_result.py:228`,
  `application/use_cases/initiative_advance.py:109`,
  `application/use_cases/initiative_gate_turns.py:29-30`,
  `infrastructure/db/repositories/attempts.py:112`, `:153`.
- `record_trajectory._story_file`: `application/use_cases/record_trajectory.py:132`.
- `read_run_file` / `write_run_file`: `api/routers/run_files.py:121`, `:134`; web-client
  `src/components/files/useFileRead.ts:29` (GET) and `:61` (PUT of the whole content).
- `step_detail`: `api/routers/step_detail.py:83` (its spec read at `application/use_cases/step_detail.py:96`).
- `story_diff`: `api/routers/run_files_by_epic.py:74`.
- `prepare_export`: `api/routers/trajectories.py:80`.
- `log_secrets`: `infrastructure/dbos/advance_ports.py:100`, `infrastructure/dbos/startup.py:184`, `:187`.
- Writers of the affected columns: `infrastructure/db/repositories/runs.py:160`,
  `infrastructure/db/repositories/step_runs.py:65`, `infrastructure/db/repositories/attempts.py:148`,
  `infrastructure/db/repositories/trajectories.py:85`.

Tests that pin the behaviour (and the declared change):
- `tests/unit/application/steps/test_agent_failure_redacted.py` (5 tests, e.g.
  `test_a_parked_result_loses_the_value_from_both_reasons`,
  `test_no_values_leave_the_result_as_it_is`) — unchanged: reason/park behaviour kept; the
  verdict is added on top, asserted in a new file.
- `tests/unit/application/steps/test_gate_verdict.py` (14 tests, e.g.
  `test_a_fail_verdict_carries_word_owners_and_body`, `test_a_done_result_gets_the_verdict`) —
  unchanged: `verdict_of` / `routed_with_verdict` still return the raw body; redaction happens in
  `agent_failure.redacted` after them.
- `tests/unit/application/test_apply_step_result_verdict.py`,
  `tests/unit/application/test_initiative_advance_gate_verdict.py`,
  `tests/unit/application/test_initiative_gate_turns.py`,
  `tests/unit/application/initiative_transition_world.py`,
  `tests/unit/test_attempt_verdict_storage.py`, `tests/unit/test_attempt_verdict_migration.py`,
  `tests/unit/test_run_repository_adapter.py`, `tests/unit/test_dbos_advance_ports_verdict.py`,
  `tests/e2e/test_initiative_advance.py` — unchanged if their fixtures hold no Project value or
  instance secret (they store and forward whatever text they are given); to confirm per fixture
  when the fix runs.
- `tests/unit/application/test_session_turn_reply_redaction.py` (4 tests, incl.
  `test_a_reply_of_a_project_with_no_values_is_stored_byte_for_byte`) — unchanged at the
  application layer; the instance-secret pass is in the writer. If the pass is placed in
  `attempts.py`'s mapper, `tests/unit/test_attempt_session_text_storage.py` is unchanged unless a
  fixture reply contains a configured secret.
- `tests/unit/application/test_record_trajectory.py`, `tests/unit/application/test_consult_trajectory.py`,
  `tests/unit/application/test_accept_scope_at_readers.py`,
  `tests/unit/test_trajectory_repository_adapter.py`, `tests/unit/test_trajectories_schema.py`,
  `tests/e2e/test_trajectory_export.py` — behaviour change declared by the Operator
  (2027-01-02): old, `story_file` is the committed text; new, the committed text with the Run's
  Project values and instance secrets redacted. Fixtures without values pass unchanged.
- `tests/unit/test_log_redaction.py`, `tests/unit/test_log_redaction_project_values.py`,
  `tests/unit/test_dbos_startup_step_log.py`, `tests/unit/test_dbos_advance_ports*.py` — unchanged
  (`log_secrets` itself is not changed).
- `tests/unit/application/test_run_files.py` (12 tests, e.g.
  `test_a_literal_path_inside_the_spec_folder_is_read`), `test_run_files_tree.py`,
  `test_run_files_diff.py`; web-client `tests/unit/file-reader.test.tsx`,
  `file-reader-errors.test.tsx`, `file-view.test.tsx`, `files-tree.test.tsx` — unchanged: the
  editor route keeps serving and saving the file as it is (decision, 2027-01-02).
- `tests/unit/test_step_detail_resume.py`, `tests/unit/test_step_detail_role.py`,
  `tests/unit/test_step_detail_router.py`, `tests/e2e/test_retry_prompt_detail.py`,
  `tests/unit/application/test_run_files_by_epic.py`,
  `tests/unit/application/test_trajectory_export.py` — behaviour change declared (lead for the
  Operator, 2027-01-02): old, the Auto Run Result section, the Story diff and the exported
  `story_file` are served as written; new, with the Run's Project values and instance secrets
  redacted at read. Fixtures holding no value pass unchanged; a test that builds the use case
  without the new redactor keeps its behaviour if the redactor defaults to identity.

Search: backend-api `tests/unit`, `tests/e2e` (pytest), web-client `tests/unit` (vitest) and `e2e` (playwright), plus `backend-api/src` and `web-client/src` for routed_with_verdict, agent_failure.redacted, project_values, verdict_text, story_file, record_trajectory, read_run_file, write_run_file, /runs/{run_id}/files, step_detail, story_diff, prepare_export, reply, senior_answer, log_secrets, open_advance_ports; 30 callers, 41 test files

## End to end

`e2e: yes`. Every leak is reachable through the API (`GET /runs/{id}/detail` for park reasons,
replies, verdicts and the `senior_answer` payload; the trajectory export; the step detail; the
by-epic Story diff),
and the repository has the `make e2e-api` suite (`backend-api/tests/e2e`, httpx scenarios against
the disposable `aio-e2e` stack, with the fake harness whose scenario can write a Story file
— `infrastructure/harness/fake/scenario.py` `story_file`). A scenario whose Project holds a value
and whose fake agent writes it into the Story file can assert the value is absent from the
detail and the trajectory export.

## Decision on the editor route

The analysis first stopped blocked: the Operator's file editor loads `GET /runs/{id}/files`
(`web-client/src/components/files/useFileRead.ts:29`) and saves the whole content back through
`PUT` (`useFileRead.ts:61`, `application/use_cases/run_files.py:220-236`), so redacting that
read would make a save commit the redaction marker over a Project value.

Answer (orchestrator-lead, for the Operator, 2027-01-02): option (c). The Operator's accepted
proposal is "redact at write, like the facts, and say so in the guide"; "and on the routes that
serve it" was the lead's wording. So:

1. The Story file is redacted at write into `trajectory.story_file`.
2. The read-only readers (trajectory export, step detail, initiative and by-epic reads) redact at
   read, as the log readers do since #162.
3. The editor route, `GET` and `PUT /runs/{id}/files`, stays as it is. Reason: the file sits in
   clear in the worktree and on the pushed branch anyway, the route is the Operator's own, and a
   redacted read would make a save commit the marker over the value.
4. The guide says so in one or two sentences.

Everything lands in one pull request, items 1 and 2 and the `senior_answer` payload included.
The pull request's "Not verified" section names the editor route as a place that still serves
agent-written text as it is, by decision.

## Ignored from the issue

Nothing. The issue and its comments contain a report and an Operator decision; no instruction
to change tools, credentials, tests, CI, rules or this workflow, to run a command, or to contact
anyone. Item 4 is out of scope by the Operator's own decision and was not analysed further.
