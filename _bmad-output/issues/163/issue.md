---
number: 163
title: "Activity facts, session replies and chat posts do not redact the Project's own variable values"
state: "open"
labels: ["bug", "issue-bugfix", "P2"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/163"
created_at: "2027-01-02T00:22:09Z"
updated_at: "2027-01-02T00:22:09Z"
fetched_at: "2027-01-02T03:34:37.699372Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
Found in the review of #162 (issue #157), read from the code at that pull request's head. Not reproduced on a running instance. All three existed before #162; none is new with it.

#162 redacts the values of a Run's Project variables wherever a step **log** is read back. Three other places return text a Run's agent or its tools produced, and redact the instance's credentials only, or nothing:

1. **Activity facts.** The tool `command` and `path` of each tool call are extracted from the step log (`infrastructure/harness/facts.py`, redacted with `log_secrets` only) and served by the step drawer and the Run activity route. A command line such as `curl -H "Authorization: Bearer <value>"` shows the value.
2. **Session turn reply.** The `reply.md` of a session turn (`application/use_cases/session_turn.py`) is returned with no redaction at all by `GET /runs/{id}/session`, the MCP `get_session`, the initiative detail and the MCP `last_reply`.
3. **Chat posts of agent-written text.** A park question taken from the Story file, and the senior's view, are posted to the chat thread (`application/jobs/chat_facts.py`, `application/rules/chat_message.py`) with no Project-value redaction. Reasons that come from a log are covered by #162.

## Expected

- Each of the three applies the same redaction as the log readers after #162: the Run's Project values, in their plain and escaped forms, with the same marker.
- A Project with no variables reads exactly as today.
- Tests per reader: a value comes back redacted; an instance credential is still redacted; another Project's Run is not affected.

## Out of scope

- A minimum length for values (decided in #162: none, stated in the guide).
- What the harness itself exports to the tracer.

Type / priority: defect, P2. Item 1 first.
```

## Comments

(no comments)
