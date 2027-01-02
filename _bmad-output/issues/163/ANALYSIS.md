---
e2e: yes
---

# Issue #163 — agent-written text other than the step log is not redacted with the Project's values

Branch `fix/163-redact-project-values-other-readers`, at `08001fc20` (origin/main, which includes
#162 / `f5b618627`). Rules read: root `AGENTS.md`, `backend-api/AGENTS.md`. AD-34 ("every project
variable is treated as secret") and the #162 helpers `domain/redaction.py`
(`redact_all`, `redaction_forms`) and `infrastructure/db/project_values.py`
(`project_log_values`) already decide what the correct behaviour is. This is a defect, not a
product decision.

## Symptom

#162 redacts a Run's Project variable values wherever a step **log** is read back. Three other
kinds of text that come from the agent, not from the orchestrator, are still stored and served
with only the instance credentials removed, or with nothing removed:

1. **Activity facts.** Each tool event's `command` and `path` are extracted from the log and
   stored in the facts tables with only the instance's `SecretStr` credentials removed.
2. **Session turn reply.** `reply.md` of a session turn is stored in `attempt.reply` exactly as
   written. It is served by `GET /runs/{id}/session` (`api/schemas/session.py:55`), the
   initiative detail (`api/schemas/initiative_detail.py:103`,
   `application/use_cases/initiative_detail_steps.py:351`) and MCP `last_reply`
   (`infrastructure/mcp/initiative_tools.py:170`).
3. **Park reasons written by agents.** A `blocked` Story file's `## Auto Run Result` section and
   the senior's view of an escalated consult become `step_run.reason` / `run.park_reason` with no
   redaction. The chat thread posts them (`application/jobs/chat_facts.py:50-61` →
   `rules/chat_message.py`). The Run detail and MCP return the same stored reason.

Correction to the report, item 1: no route returns an event's `command`. The step drawer returns
the `path`s of `read` events (`application/use_cases/run_step_drawer.py:203-204`, `files_read`).
`command` is stored at rest in `public` and read by metric methods
(`application/metrics/methods/*.py`). `POST /runs/{id}/activity` (`api/routers/run_activity.py`)
records focused seconds and has nothing to do with facts. So the leak is the stored row, plus
the drawer's `files_read`.

## Expected and actual

- Expected (AD-34; issue's "Expected"): each of the three is redacted the same way as the log
  readers after #162. Every form `redaction_forms` gives for the Run's Project values (plain,
  JSON-escaped, doubly escaped, long lines of multi-line values) is replaced by `***`, along with
  the instance credentials. A Project with no variables reads exactly as it does today. Another
  Project's Run is not affected.
- Actual: the value is stored and served in clear. For example, a tool command
  `curl -H "Authorization: Bearer <value>"`, a reply that quotes a value, or a blocked Story file
  whose `Blocking condition:` names a value.

## Root cause

Each of the three places where the text is made passes it on without the Run's Project values.

**1 — `backend-api/src/orchestrator/infrastructure/harness/facts.py:56-58`**

```python
def build_log_facts(settings: Settings) -> dict[str, LogFacts]:
    """The extractors this instance has, by harness name."""
    secrets = log_secrets(settings)
```

together with `facts.py:48-53`:

```python
    def _redacted(self, text: str | None) -> str | None:
        ...
        for secret in self._secrets:
            text = redact(text, secret)
```

`RedactingLogFacts` only ever gets the instance credentials. `extract(attempt, log_path)`
(`facts.py:35`) has `attempt.run_id`, but there is no run-values resolver to call with it.
#162 added one for `RealLogReader` (`infrastructure/process/logs.py:80-99`,
`for_runs(project_log_values(...))`) but left this wrapper out. The wrapper also uses single
`redact` calls instead of `redact_all` over `redaction_forms`, so the escaped forms a
stream-json log holds would not be matched even if it had the values.
`record_attempt_facts.py:92` stores what it returns; the facts rows are append-only ("Data
capture"), so the value stays.

**2 — `backend-api/src/orchestrator/application/use_cases/session_turn.py:292-296`**

```python
def _reply(turn: Turn) -> dict[str, Any]:
    """The reply file, decoded whatever bytes the senior wrote; a link is not followed."""
    workspace = require_workspace(turn.ctx, str(agent_workdir.tree(turn.ctx)))
    text = None if workspace.is_link(REPLY) else workspace.read_lenient(REPLY)
    return {"reply": session.capped(text)}
```

The reply file's text goes straight into `attempt.reply`. `turn.ctx.ports.run_env` is already
set from the Run's environment (`session_turn.py:178-179`, wired at
`infrastructure/dbos/session_walker.py:52` and `infrastructure/dbos/startup.py:351`). It holds
the decrypted `project.env_vars` that `agent_failure._project_values` uses, but nothing reads it
here.

**3a — Story-file block reason: `backend-api/src/orchestrator/application/rules/routing.py:164-169`**

```python
    section = story_file.auto_run_result
    return StepResult(
        status="blocked",
        gate=gate,
        reason=section,
        park=Park(kind="blocked", reason=section, path=path),
    )
```

This result is returned unchanged through `application/steps/agent_tail.py:183-199`
(`_route`), along with `story.blocking_condition`, which `rules/outcome.py:18` folds into a
`protected_path` reason. `agent_tail._route` is the first place that has the `StepContext` and
therefore the Run's values (#162 redacted provider reasons there via `agent_failure`). It does
not redact the Story-file text.

**3b — senior's view: `backend-api/src/orchestrator/application/steps/agent_consult.py:359`**

```python
    reason = template.format(question=stop.question, why=value, reason=value, line=value)
```

`value` is the senior's own words from the decision file (`agent_consult.py:294-297`,
`ESCALATED = "{question} · senior: {reason}"`) or a git message. The result becomes the park
reason without redaction. `chat_facts._question` (`chat_facts.py:80-86`) splits this stored
reason into question and view and posts both.

## Reproduction

Level: **unit** (no Postgres, no network). Each place is a pure function of its inputs plus the
existing fakes. New test files (hard rule 1: adding tests is free):

1. `backend-api/tests/unit/infrastructure/harness/test_facts_project_redaction.py`: wrap
   `ScriptedLogFacts` (`tests/unit/fakes/log_facts.py`) in `RedactingLogFacts` with a run-values
   resolver answering `("s3cr3t-value",)` for the attempt's `run_id`. The event has
   `command='curl -H "Authorization: Bearer s3cr3t-value"'` and
   `path='/w/s3cr3t-value/a.py'`, plus a JSON-escaped form of a value containing `"`.
   Failing assertion: `facts.events[0].command == 'curl -H "Authorization: Bearer ***"'`.
   Today this fails because the wrapper takes no resolver, and with instance secrets alone the
   value comes back in clear. Companion cases: an instance credential is still `***`; a resolver
   returning `()` (another Project, or none) returns the command unchanged.
2. `backend-api/tests/unit/application/test_session_turn_reply_redaction.py`: with
   `session_turn_fixtures.py`, give the Run environment
   `ProjectContext(env_vars={"API_TOKEN": "s3cr3t-value"})` and write `reply.md` =
   `"set s3cr3t-value in the header"`, then `commit_turn`. Failing assertion:
   `stored.reply == "set *** in the header"` (today: the clear text). Companion: with no
   env_vars the reply is stored byte-for-byte as today.
3. `backend-api/tests/unit/application/steps/test_agent_park_reason_project_redaction.py`: use
   the `with_values` helper pattern of `test_agent_failure_project_redaction.py:31`.
   (a) A dispatch whose Story file is `status: blocked` with
   `Blocking condition: needs s3cr3t-value rotated`. Failing assertion:
   `"s3cr3t-value" not in result.park.reason and "***" in result.park.reason` (same for
   `result.reason`, and for the `story blocked: …` text of a `protected_path` hit).
   (b) A consult whose decision file escalates with a reason naming the value. Failing
   assertion: `result.park.reason == f"{QUESTION} · senior: ***"`.
   Then `stop_facts` on the stored Run posts neither value
   (`tests/unit/application/test_chat_facts*.py` pattern).

## Fix

One helper, applied where each text is made. No schema, route or contract change.

- **Shared:** make `agent_failure._project_values(ctx)` public (`project_values(ctx)`, still
  `redaction_forms(run_env.project.env_vars.values())` or `()`), so every application-side place
  redacts from the same source.
- **1:** `RedactingLogFacts.__init__(inner, secrets, run_values: Callable[[UUID],
  Sequence[str]] | None = None)`. `_redacted` becomes
  `redact_all(text, (*secrets, *redaction_forms(run_values(attempt.run_id))))`, resolved once per
  `extract`. `build_log_facts(settings, run_values=None)` passes it through. The composition
  roots that store facts pass `project_log_values(session_factory, settings)`:
  `infrastructure/dbos/startup.py:192` and `:218`, and `infrastructure/facts_jobs.py:25`.
  `api/providers_step_drawer.py:38` only reads name, version and capabilities; pass it there too
  for uniformity. As #162 did for readers (`test_log_redaction_project_values.py`), add a test
  that no storing composition root builds the registry without run values. This removes the
  cause (the extractor that writes the row lacks the values), so the stored row is clean and
  so is every reader of it. Rows stored before the fix stay as they are: fact rows are never
  updated (root AGENTS.md "Data capture"). Redacting them on read would be a separate
  decision and is not needed for this fix.
- **2:** in `session_turn._reply`, `redact_all(text, project_values(turn.ctx))` **before**
  `session.capped`, so the cap cannot cut a value in half and leave part of it unmatched.
- **3:** in `agent_tail._route`, redact the returned `StepResult`'s `reason` and `park.reason`
  and the returned `blocking_condition` with `project_values(ctx)`. In `agent_consult._parked`,
  redact the formatted `reason` (which covers the senior's words and git output; `stop.question`
  is already redacted, because it is the stored park reason). The stored reason is then
  clean, so the chat post, the Run detail and MCP all read it clean. This follows #162's
  approach: redact "where each reason is made" (`agent_failure.py` module docstring).
  `rules/routing.py`, `rules/outcome.py`, `jobs/chat_facts.py` and `rules/chat_message.py` stay
  as they are.

This fits in one reviewable pull request: about five source modules, three composition lines
and four new test files. It needs no AGENTS.md or spine change.

## Blast radius

### Callers of what changes

- `RedactingLogFacts(...)`: `src/orchestrator/infrastructure/harness/facts.py:59`, `:61`, `:62`,
  `:63`. Tests: `tests/unit/infrastructure/harness/test_facts_registry.py:47`,
  `tests/unit/infrastructure/harness/test_redacting_read_paths.py:25`.
- `build_log_facts(...)`: `src/orchestrator/infrastructure/dbos/startup.py:192`, `:218`;
  `src/orchestrator/infrastructure/facts_jobs.py:25`;
  `src/orchestrator/api/providers_step_drawer.py:38`. Tests:
  `test_facts_registry.py:24`, `:30`; `test_claude_facts.py:554`;
  `test_claude_read_events.py:79`.
- `facts_jobs(...)` (its wiring changes): tests `tests/unit/test_facts_jobs.py:53`, `:71`;
  `tests/unit/test_record_attempt_facts_subscription.py:91`.
- `RedactingLogFacts.extract` is reached through `record_attempt_facts.py:92`
  (`application/use_cases/record_attempt_facts.py`), from `agent_tail.record_facts`
  (`agent_tail.py:202-210`, also `session_turn.py:252`) and the facts sweep
  (`application/jobs/facts_sweep.py` via `facts_jobs.py:27`).
- `session_turn._reply`: `src/orchestrator/application/use_cases/session_turn.py:249` (only
  caller). Reached from `commit_turn`, which is called by the session walker
  (`infrastructure/dbos/session_walker.py:43`) and the start-up sweep (`startup.py:348-355`).
- `agent_failure._project_values` → `project_values`: `agent_failure.py:35`, `:50`.
- `agent_tail._route`: `agent_tail.py:163` (only caller).
- `agent_consult._parked`: `agent_consult.py:173`, `:182`, `:186`, `:202`, `:216`, `:221`,
  `:231`, `:289`, `:292`, `:297`, `:299`, `:306`, `:338`, `:341`. `:128` builds a `FAILED` reason
  inline without going through `_parked`, so the fix redacts it too.
- Unchanged but affected readers (they read the stored text): `run_step_drawer.py:203-204`;
  `api/schemas/session.py:55`; `api/schemas/initiative_detail.py:103`;
  `initiative_detail_steps.py:351`; `session_view.py:63`; `mcp/initiative_tools.py:170`;
  `jobs/chat_facts.py:50-61`; `rules/chat_message.py`.

### Tests that pin the changed behaviour, and what the fix declares for each

- `tests/unit/infrastructure/harness/test_facts_registry.py`: `test_the_registry_holds_every_harness_extractor`,
  `test_the_codex_and_opencode_extractors_are_wrapped_and_local_is_opencode`,
  `test_a_stored_command_carries_stars_in_place_of_an_instance_secret`. **Unchanged.** The keys
  and wrapping are the same, `run_values` defaults to `None`, and an instance secret is still
  `***`.
- `tests/unit/infrastructure/harness/test_redacting_read_paths.py` (its `RedactingLogFacts(..., (token,))`
  test). **Unchanged.** Positional `secrets` is kept and it asserts instance-secret redaction.
- `tests/unit/infrastructure/harness/test_claude_facts.py` (the test at `:554` asserting the
  registry's `claude` entry is a `RedactingLogFacts`) and `test_claude_read_events.py` (`:79`).
  **Unchanged.** The registry type and keys are the same.
- `tests/unit/test_facts_jobs.py`: `test_the_default_cron_is_hourly_and_the_job_is_named`,
  `test_the_job_runs_a_sweep_in_its_own_session`, `test_the_walker_hands_its_steps_a_facts_scope`;
  `tests/unit/test_record_attempt_facts_subscription.py` (`:91`). **Unchanged.** The names, cron
  and session behaviour stay. `project_log_values` builds no key and opens no session until it
  is called, and then only for a Run that has values (`project_values.py:7-9`).
- `tests/unit/application/test_session_turn_commit.py`: the tests asserting
  `reply == "The route is in \`api/v2\`."`, `test_a_missing_reply_file_stores_an_empty_reply`,
  `test_a_reply_that_is_a_link_is_not_read`, `test_a_long_reply_is_capped`;
  `tests/unit/application/test_session_turn_done_with_reply.py`:
  `test_a_turn_is_stored_done_only_with_its_reply_and_end` and
  `test_the_start_up_sweep_closes_an_exited_turn_done_with_its_reply`. **Unchanged.** The
  fixtures (`session_turn_fixtures.py`) declare no Project env_vars, so the redaction set is empty
  and `redact_all` returns the text as is. The cap still applies, after redaction.
- Other session-turn tests (`test_session_turn_dispatch.py`, `test_session_turn_facts.py`,
  `test_session_turn_hardening.py`, `test_session_close.py`, `test_merge_session_turns.py`,
  `test_conversation_messages.py`, `tests/unit/test_session_turn_hold.py`,
  `tests/unit/test_dbos_session_walker.py`). **Unchanged**, for the same reason: no values.
- Consult reason tests: `tests/unit/application/test_consult_run.py` (`:209`, `:411`),
  `test_consult_review_run.py` (`:211`, `:316`), `test_consult_review_loop.py` (`:146`),
  `test_walk_consult_loop.py` (`:253`). **Unchanged.** Their contexts carry no Project values
  matching `QUESTION` or the senior's text, so the formatted reasons are identical.
- Story-file and park-reason tests: `tests/unit/application/steps/test_agent_tail_unattended.py`,
  `test_outcome_rule.py`, `test_routing_rule.py`, `test_routing_exit_reason.py`,
  `test_routing_provider_status.py`, `tests/unit/test_story_file.py`. **Unchanged.** `routing`,
  `outcome` and `story_file` are not modified, and agent-tail contexts without matching values
  route to the same text.
- #162 tests using the helper being renamed: `tests/unit/application/steps/test_agent_failure_project_redaction.py`,
  `test_agent_failure.py`, `test_agent_failure_gateway.py`. **Unchanged.** They call
  `provider_reason` / `gateway_reason` / `failure_reason`, not the private helper.
- Chat tests: `tests/unit/application/test_chat_facts.py`, `test_chat_facts_chat_answers.py`,
  `test_chat_facts_demo.py`, `test_chat_message.py` (`:86`, `:99`). **Unchanged.** Chat code is
  not modified; it reads stored reasons.
- E2E: `tests/e2e/test_project_value_redaction.py`
  (`test_a_project_value_a_run_prints_is_redacted_on_every_read`,
  `test_another_projects_run_printing_the_same_text_reads_it_in_clear`). **Unchanged.** Log
  readers are not modified. No skipped, xfail or fixme test names these symbols (searched).
- `test_log_redaction_project_values.py`, `test_project_log_values.py` (#162). **Unchanged.** The
  reader and resolver are not modified.

No existing test needs a behaviour-change revision. The declared behaviour change is new: a
Project value in a stored fact `command`/`path`, a stored session reply or an agent-written park
reason reads `***` (old: clear text). The new test files assert it.

Search: backend-api `tests/unit` (pytest, `make test`) and `tests/e2e` (`make e2e-api`), and
`src/` for `build_log_facts`, `RedactingLogFacts`, `facts_jobs`, `log_secrets`,
`_project_values`/`provider_reason`/`gateway_reason`, `commit_turn`/`session_commit`, `_reply`,
`reply`, `last_reply`, `ESCALATED`/`senior:`, `story blocked`, `auto_run_result`,
`blocking_condition`, `routed_outcome`, `stop_facts`/`chat_facts`, `EventFact`/`.events`,
`.command`, `redaction_forms`/`redact_all`, `env_vars`; web-client not affected (no contract
change). 29 callers, 30 tests.

## End to end

`e2e: yes`. The defect can be reached through the API, and the repository has the httpx e2e
suite `backend-api/tests/e2e` (`make e2e-api`, run by `make e2e` in the disposable `aio-e2e`
stack). The `fake` harness (`infrastructure/harness/fake/scenario.py`) writes a scripted Story
file. A test-owned template (hard rule 6) with an `agent` row whose fake scenario writes
`status: blocked` with a `Blocking condition:` naming a Project value, in a Project created with
that value through `POST /projects`, shows the chain end to end: encrypted storage, the real
resolver, the walker's `run_env`, and `GET /runs/{id}` `park_reason` (which the chat post
reads). The case should assert `***` and no clear value, and, as in
`test_project_value_redaction.py`, that another Project's Run writing the same text reads it in
clear. New file: `backend-api/tests/e2e/test_project_value_redaction_park_reason.py`. The
session-reply and facts paths are covered at unit level: a session turn needs a senior harness
and an interactive park that the fake stack does not script cheaply, and facts `command`s are
not served by any route.

## Ignored from the issue

Nothing. The issue asks for no command, tool, credential, CI or rule change. Its "Out of scope"
items (a minimum value length, decided in #162; what the harness exports to the tracer) are
respected. Two side observations are not part of this fix:

- The Story file itself stays readable in clear through the Run files routes
  (`api/schemas/run_files.py`), because it is a worktree file the agent wrote.
- Fact rows stored before the fix are not rewritten (append-only).
