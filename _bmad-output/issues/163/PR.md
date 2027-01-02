# fix: agent-written facts, replies and park reasons kept Project values in clear (#163)

## Defect

#162 redacts a Run's Project variable values wherever a step log is read back. Three other kinds of text, written by the agent or its tools rather than by the orchestrator, were stored and served with only the instance credentials removed, or with nothing removed:

1. **Activity facts.** A tool event's `command` and `path` were stored in the facts tables with only the instance `SecretStr` credentials redacted. One example is `curl -H "Authorization: Bearer <value>"`. The step drawer's `files_read` serves the stored `path`, and metric methods read `command`.
2. **Session turn reply.** `reply.md` was stored in `attempt.reply` exactly as written. `GET /runs/{id}/session`, the initiative detail and MCP `last_reply` then served it.
3. **Agent-written park reasons.** These are a `blocked` Story file's `## Auto Run Result` section (including `Blocking condition:`), the `story blocked: …` part of a `protected_path` reason, and the senior's words in an escalated or failed consult. They became `step_run.reason` / `run.park_reason` unredacted. The Run detail, MCP and the chat thread post read that stored reason.

## Root cause

Each place that creates this text passed it on without the Run's Project values:

- `backend-api/src/orchestrator/infrastructure/harness/facts.py:56-58` (before the fix): `build_log_facts(settings)` gave `RedactingLogFacts` only `log_secrets(settings)`. The wrapper had no per-Run resolver, unlike `RealLogReader.for_runs` from #162. It also redacted with single `redact` calls, so the JSON-escaped forms that `redaction_forms` produces would not have matched either. Fact rows are append-only, so what the extractor stores is what every reader gets.
- `backend-api/src/orchestrator/application/use_cases/session_turn.py:292-296` (`_reply`): the reply file's text went straight into `session.capped` and `attempt.reply`. `turn.ctx.ports.run_env` already held the decrypted Project values, but nothing here read them.
- `backend-api/src/orchestrator/application/steps/agent_tail.py:183-199` (`_route`): the routed `StepResult` from `rules/routing.py:164-169`, which carries the Story file section, was returned unchanged, along with `story.blocking_condition`. `_route` is the first place that has the `StepContext` and so the Run's values.
- `backend-api/src/orchestrator/application/steps/agent_consult.py:359` (`_parked`) and `:128` (`offer`, git failure): the formatted reason, which holds the senior's words or git output, became the park reason unredacted.

## Fix

Everything uses one source, redacting where the text is created. There is no schema, route or contract change.

- `application/steps/agent_failure.py`: `_project_values` becomes public as `project_values(ctx)` (`redaction_forms` of `run_env.project.env_vars`, or `()` without a `run_env`). Two new helpers: `redacted(result, values)`, which redacts a `StepResult`'s `reason` and `park.reason`, and `redact_text`.
- `infrastructure/harness/facts.py`: `RedactingLogFacts` takes an optional `run_values: Callable[[UUID], Sequence[str]]`. It resolves the values once per `extract` and redacts `command` and `path` with `redact_all` over the instance secrets plus `redaction_forms(run_values(attempt.run_id))`. `build_log_facts(settings, run_values=None)` passes the resolver through.
- `infrastructure/dbos/startup.py` (both registries), `infrastructure/facts_jobs.py` and `api/providers_step_drawer.py` build the registry with `project_log_values(session_factory, settings)`, the resolver #162 uses for log readers.
- `application/use_cases/session_turn.py` `_reply`: `redact_all(text, project_values(turn.ctx))` runs before `session.capped`, so the cap cannot cut a value and leave part of it.
- `application/steps/agent_tail.py` `_route`: returns `agent_failure.redacted(routed, values)` and the redacted blocking condition.
- `application/steps/agent_consult.py`: the formatted reason in `_parked` and the inline `FAILED` reason in `offer` are passed through `redact_all(..., project_values(ctx))`.

A Project with no variables gives an empty value set. The text then reads exactly as before (`redacted` returns the same object when there are no values). Another Project's Run is unaffected.

## Tests

- **Reproduction** (`_bmad-output/issues/163/repro.sh`; committed in `test: reproduce issue #163 (orchestrator)`, unchanged since):
  - `tests/unit/infrastructure/harness/test_facts_project_redaction.py`
  - `tests/unit/application/test_session_turn_reply_redaction.py`
  - `tests/unit/application/steps/test_agent_park_reason_project_redaction.py`

  With the production change reverted: 8 failed, 3 passed. Each failure is an AssertionError showing the clear value in the stored command or path, the stored reply, or the park reason. The 3 passing tests are the "no values / another Project reads in clear" companions. With the fix: 11 passed.
- **New unit tests:**
  - `tests/unit/infrastructure/harness/test_facts_registry_run_values.py`: every composition root that builds the extractor registry passes `project_log_values(session_factory, settings)`. This mirrors `test_log_redaction_project_values.py` from #162.
  - `tests/unit/application/steps/test_agent_failure_redacted.py`: covers the branches of `redacted` (no park, no reason, parked, no values) and checks that a done Story with Project values still routes `done`.
- **Existing tests:** none changed. No declared behaviour change required a revision. The fixtures of the existing facts, session-turn, consult and routing tests carry no Project values that match their text.
- **End to end (new):** `tests/e2e/test_project_value_redaction_park_reason.py`. On the `fake` harness and the gates fixture, a Project created through `POST /projects` with the value `intent gap` parks `blocked` on story 1. The Run detail's park reason then reads `Blocking condition: ***` and does not contain the value. A Run in a Project without variables reads the condition in clear.
- `make lint`: pass. `make test`: pass (backend 16730 passed, 2 skipped, coverage thresholds met; web-client 4083 and dashboard 929 vitest tests passed).

## Not verified

- The new e2e case has not been run: `make e2e` / `make e2e-api` need the disposable docker stack, and it was not started in this Run.
- Fact rows, replies and park reasons stored before this fix are not rewritten. Fact rows are append-only, and there is no redaction on read for them.
- If a Project value fails to decrypt, `project_log_values` raises `DecryptionError`, and a facts extraction for that Run fails instead of storing unredacted rows. This failure path is not exercised by any test in this change.
- Senior-written text outside park reasons is still stored as written. This covers the `senior answered: <first line>` row reason of an answered consult (`agent_consult.py:315`), the consult record's answer, and `senior_answer` gate records, which the chat thread lists as answers. This change does not cover it.
- The Story file itself stays readable in clear through the Run files routes, because it is a worktree file the agent wrote.
