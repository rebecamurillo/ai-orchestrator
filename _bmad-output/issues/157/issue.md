---
number: 157
title: "Step logs read back through the API and into retry prompts do not redact the Project's own variable values"
state: "open"
labels: ["bug", "issue-bugfix", "P2"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/157"
created_at: "2027-01-01T16:45:16Z"
updated_at: "2027-01-01T16:45:16Z"
fetched_at: "2027-01-01T23:32:48.778039Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
Found in the review of #156 (issue #40), read from the code at main df3474fc. Not reproduced on a running instance.

## What happens

A step's log is redacted when it is read back, but only for the instance's own credentials. `log_secrets` (`backend-api/src/orchestrator/infrastructure/process/logs.py:35-55`) builds the list from the `SecretStr` fields of `Settings`. The values of the Run's **Project** variables are not in it.

The spine says every Project variable is treated as secret (`ARCHITECTURE-SPINE.md`, "Secret variables (BR-16, AC-17)"), and hard rule 5 says secrets never appear in logs.

So when a process of a Run prints a Project variable, the value is readable:

- in the step log pages and the log download of the Run;
- in the log tail of the Run detail (`StepRow.latest.log_tail`);
- in the text of a failed `verify` that is put into the retry prompt of the next agent attempt (`application/use_cases/walk_context.py`), which goes to the Gateway, and to the tracer when prompt logging is on.

Today this is reachable through an `agent` row: the harness gets the Project variables, and anything it or its tools print lands in the attempt log. With #40 fixed (#156), a `run:` (shell) row gets them too, so a failing test that dumps its environment, or a script run with `set -x`, would print them as well.

## Expected

- Wherever a step log is read back for the API or for a prompt (log pages, download, log tail, the verify-failure text, a park reason that quotes output), the values of that Run's Project variables are redacted the same way the instance's credentials are, with the same marker.
- The same for the output of the tier-2 analysis commands, which also receive Project variables (`application/analysis/tier2.py`).
- A Project with no variables reads exactly as today.
- Tests: a log that contains a Project variable's value comes back redacted through each reader; an instance credential is still redacted; a Run of another Project is not affected by this Project's values.

## Out of scope

- Redacting the log file on disk.
- Any change to which variables a row receives.

Type / priority: defect, P2. #156 is not merged before this is fixed.
```

## Comments

(no comments)
