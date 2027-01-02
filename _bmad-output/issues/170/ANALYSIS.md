---
e2e: yes
---

# Issue #170 — agent-written text still stored or served as it is

Status of this analysis: **blocked** on a product decision (see "Blocking decision" at the end).
Everything the analysis could settle from the code is recorded below so the next Run picks it up.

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

Expected (Operator decision on the issue, 2027-01-02): agent-written text that is stored or
served carries none of the Run's Project values (AD-34) and none of the instance credentials
(AD-5, hard rule 5). Instance credentials are removed in the infrastructure writers so the
application layer never holds them; the verdict is redacted where stored and forwarded; the
Story file is redacted at write into `trajectory.story_file` and on the routes that serve it;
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

**Item 3 — the Run files route.** `application/use_cases/run_files.py:296-309` (`_read`) returns
`workspace.read(resolved)` as `RunFile.content`, served by `GET /runs/{id}/files`
(`api/routers/run_files.py:121`). Also `application/use_cases/step_detail.py:96` serves the spec
file read at `end_sha`.

**Comment — `senior_answer` payload.** The record's display text is redacted since #169
(`domain/values.py:93-94`), the payload's `text` is kept for the resume
(`application/use_cases/apply_consult.py:103`) and returned by the Run detail with the record.

**Item 5 — checked here.**
- `metrics.analyse`: `application/steps/metrics_analyse.py:63-66` builds
  `FAILED.format(line=f"{failed.repository_path}: {_first_line(failed.output)}")` from the
  analysis output; the analysis output is already redacted since #162, so the line is derived
  from redacted text (to be confirmed by a test in the fix, not a leak found here).
- Pull request notes, the Run summary and the retro file are files the agent writes in the
  worktree; they reach the API through the same `GET /runs/{id}/files` read as the Story file,
  so they fall under the same blocking decision below.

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
- **Item 3, trajectory:** redact `_story_file`'s result in `record_trajectory.py` with the Run's
  Project values (a `run_values` callable injected by the composition root, as
  `infrastructure/db/project_values.project_log_values` already provides to facts and logs) plus
  instance secrets; document in the guide that `trajectory.story_file` is stored redacted.
- **Comment:** redact `payload.text` of `senior_answer` records in the Run detail mapping
  (the API schema layer), leaving the stored payload intact.
- **Item 3, Run files route / item 5 files:** **not decidable here** — see the blocking decision.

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
- `step_detail` spec read: `application/use_cases/step_detail.py:96`.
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
  `file-reader-errors.test.tsx`, `file-view.test.tsx`, `files-tree.test.tsx` — **depend on the
  blocking decision**.

Search: backend-api `tests/unit`, `tests/e2e` (pytest), web-client `tests/unit` (vitest) and `e2e` (playwright), plus `backend-api/src` and `web-client/src` for routed_with_verdict, agent_failure.redacted, project_values, verdict_text, story_file, record_trajectory, read_run_file, write_run_file, /runs/{run_id}/files, reply, senior_answer, log_secrets, open_advance_ports; 27 callers, 35 test files

## End to end

`e2e: yes`. Every leak is reachable through the API (`GET /runs/{id}/detail` for park reasons,
replies, verdicts and the `senior_answer` payload; the trajectory export; `GET /runs/{id}/files`),
and the repository has the `make e2e-api` suite (`backend-api/tests/e2e`, httpx scenarios against
the disposable `aio-e2e` stack, with the fake harness whose scenario can write a Story file
— `infrastructure/harness/fake/scenario.py` `story_file`). A scenario whose Project holds a value
and whose fake agent writes it into the Story file can assert the value is absent from the
detail and the trajectory export.

## Blocking decision

The Operator's ruling says the Story file is redacted "on the routes that serve it". The main
route that serves it, `GET /runs/{id}/files`, is also the source of the Operator's file editor:
`web-client/src/components/files/useFileRead.ts:29` loads `content` from that GET, and
`saveFile` (`useFileRead.ts:61`) sends the whole edited content back through
`PUT /runs/{id}/files`, which writes, stages and commits it
(`application/use_cases/run_files.py:220-236`). Redacting the GET means any save of a Story file
(or PR notes, summary, retro file — item 5) that holds a Project value commits the redaction
marker over the value into the worktree. The ruling, the code and the docs do not settle which
behaviour is wanted:

- (a) redact the GET and refuse a PUT whose content still carries the redaction marker where the
  file holds a value (new refusal, new UI copy);
- (b) redact the GET and restore values on PUT (a merge rule);
- (c) redact only the read-only readers (trajectory export, step detail, files-by-epic, initiative
  detail) and leave the editor route as it is, since only the `ORCHESTRATOR_TOKEN` holder reaches
  it;
- (d) serve the editor a redacted, read-only view when a file holds a value.

This is a product decision for the Operator. The rest of the fix (items 1, 2, the trajectory
write, the `senior_answer` payload) is settled above and could land as one pull request once the
editor question is answered; splitting it off would need the Operator's word too.

## Ignored from the issue

Nothing. The issue and its comments contain a report and an Operator decision; no instruction
to change tools, credentials, tests, CI, rules or this workflow, to run a command, or to contact
anyone. Item 4 is out of scope by the Operator's own decision and was not analysed further.
