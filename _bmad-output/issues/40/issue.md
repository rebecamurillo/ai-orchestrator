---
number: 40
title: "Shell rows run with an empty env, while the spine says they run with the Project env (unreproduced)"
state: "open"
labels: ["bug", "issue-bugfix", "P3"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/40"
created_at: "2026-11-29T16:21:01Z"
updated_at: "2027-01-01T11:01:34Z"
fetched_at: "2027-01-01T15:42:41.657613Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
## What was found
The spine says shell rows run with the Project env. The code runs them with an empty env.

Found by reading while fixing #33 (PR #39). Not reproduced.

## Needed
Reproduce it with a shell row that prints the name of one Project env var. Then decide which side is right: the code passes the Project env, or the spine is amended. Passing the env exposes Project variables to shell rows, so that choice belongs to the repository owner.
```

## Comments

### Comment by BeckyM-ai (COLLABORATOR), 2026-12-25T21:24:57Z

```text
Triage 2026-12-25, against main 33983a0e.

**State:** still open, confirmed by reading. `application/steps/shell.py:79` passes `env={}`; the spine's kinds table and `guide/workflows/customize.md` both say a shell row runs with the Project env.
**Impact:** a shell row that needs a Project variable fails; the way round is to write the value in the command.
**Decision needed:** make the code do what the spine and the guide say (recommended: the Project env already reaches the harness, so nothing new is exposed), or amend both texts. Once decided this is a unit-testable defect, ready for `issue-bugfix`.
**Type / priority:** defect (code against spine), P3.
```

### Comment by BeckyM-ai (COLLABORATOR), 2027-01-01T11:01:33Z

```text
Decision 2027-01-01 (Operator, on the lead's recommendation): the code is fixed to match the spine and the guide. A `shell` row runs with the Project env, filtered like every other process the engine starts.

**State on main (808ec9a3):** `application/steps/shell.py:79` starts the command with `env={}`. The spine kinds table (`ARCHITECTURE-SPINE.md:826`) and `guide/workflows/customize.md:126` both say "with the Project env". The module docstring (`shell.py:20-25`) gives the reason as "`StepContext` carries no field" for the vars. That is no longer true: the walker sets `run_env` for every executor step (`infrastructure/dbos/walker.py:226-227`), and `run_env.project.env_vars` holds the decrypted vars (`application/steps/context.py:109`, `:147`). Agent rows already receive them (`application/steps/agent_env.py:32` → `infrastructure/harness/env.py:171-172`).

**Expected**
- A `shell` row's process receives the Project's variables. Test: a Project var `FOO=bar` and a row `run: echo "$FOO"` writes `bar` to the row log.
- The vars are filtered the same way the tier-2 analysis commands filter them (`application/analysis/tier2.py:52-67`, `command_env`). `GITHUB_TOKEN` and `DATABASE_URL` are dropped, and so is every name starting with `LITELLM_`, `LANGFUSE_`, `ORCHESTRATOR_` or `OTEL_LOG_`. Reuse that one function; do not write a third copy of the list. Test: a Project env that somehow holds `GITHUB_TOKEN` (save already refuses it, `domain/entities/project.py:43-53`) still does not reach the shell process.
- `PATH`, `HOME`, `LANG`, `TERM` and `GIT_TERMINAL_PROMPT` still come from the runner and win over any Project var (`infrastructure/process/runner.py:211-222`). No change is needed there; one test pins it for a shell row.
- The stale paragraph in `shell.py:20-25` is rewritten to say what the code now does.
- A Project with no variables behaves exactly as today.

**Out of scope**
- The harness contract (`ORCH_*`, `LITELLM_*`, `LANGFUSE_*`, `TRACEPARENT`) is not given to shell rows.
- No change to agent rows, `git.*` rows, the spine or the guide text.
- No masking of a value a command prints on purpose.

Ready for `issue-bugfix`.
```
