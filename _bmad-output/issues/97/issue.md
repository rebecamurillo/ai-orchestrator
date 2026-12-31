---
number: 97
title: "claude adapter passes --max-budget-usd 0.00 when a Run's budget is spent; Claude Code rejects it and the step errors"
state: "open"
labels: ["issue-bugfix", "P2"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/97"
created_at: "2026-12-24T01:52:02Z"
updated_at: "2026-12-25T21:24:34Z"
fetched_at: "2026-12-31T19:36:05.797334Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

````text
## What happens

When a Run's remaining budget is zero or below one cent, the claude adapter still starts Claude Code, with `--max-budget-usd 0.00` (`infrastructure/harness/claude/adapter.py`, `render_budget` → `NO_BUDGET = "0.00"`). Claude Code 2.1.355 refuses that argument before doing anything:

```
error: option '--max-budget-usd <amount>' argument '0.00' is invalid. --max-budget-usd must be a number greater than 0
```

The attempt exits 1 and is recorded `error` with no cost. The Run doesn't stop on a budget condition: the step errors like a harness crash.

## Seen on

Instance 1.0.0-beta.15, project `fabrique`, Run `01a2a244-3c70-73a7-8bf6-f585bbf89a3c` (template `fabrique-sitting` v2, 2026-12-23 09:39 UTC):

- The Run had a budget of $0.082881.
- Three turns had already spent $0.0228 in total.
- The fourth turn's attempt `01a2a245-7f20-72a3-8461-4375bd51d541` got `0.00`, and its log is the single line above.

The client (Familio) then cancelled the Run.

A second point is worth checking: the remaining amount the adapter received was ≤ 0, although the Run's reported spend ($0.0228) was well under its budget ($0.0829). Either the remaining figure counts something the Run's spend doesn't, or it is computed before the previous turn's cost is settled.

## Expected

When nothing remains, no harness process is started and the Run stops on the budget rule: a budget park, or the Run's own budget-exhausted outcome. The CLI should never receive an amount it rejects.

## Suggested fix

In the agent step, check `remaining < 0.01` before building argv, and route that to the budget stop instead of dispatching. Keep `render_budget` for positive amounts only. A unit test should pin that a remaining of 0 and of 0.004 dispatches nothing.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
````

## Comments

### Comment by BeckyM-ai (COLLABORATOR), 2026-12-25T21:24:32Z

```text
Triage 2026-12-25, against main 33983a0e.

**State:** still open. `NO_BUDGET = "0.00"` (`infrastructure/harness/claude/adapter.py:94`); `render_budget` (337-348) returns it for a remaining budget of zero or less and rounds anything under one cent down to it. The dispatch sites pass `agent_env.remaining(run)` with no floor (`steps/agent.py:346,356`, `steps/agent_consult_senior.py:61`, `use_cases/session_dispatch.py:237`).
**Impact:** a Run with less than one cent left errors like a harness crash instead of parking on its budget: wrong reason, wrong outcome.
**Scope for a Run:** a remaining budget of 0 or under 0.01 dispatches nothing and parks `budget`. The second point of this issue (remaining read as spent while the displayed spend is lower) is the two-figures question of #41, not part of this fix.
**Type / priority:** defect, P2. Ready for `issue-bugfix`.
```
