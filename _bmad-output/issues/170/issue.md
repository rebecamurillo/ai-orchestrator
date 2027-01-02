---
number: 170
title: "Agent-written text still stored or served as it is: instance credentials in stop reasons and replies, the spec-gate verdict, the Story file and the trajectory"
state: "open"
labels: ["bug", "issue-bugfix", "P3"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/170"
created_at: "2027-01-02T04:28:23Z"
updated_at: "2027-01-02T09:51:33Z"
fetched_at: "2027-01-02T10:21:09.140891Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
Found in the review of #169 (issue #163), read from the code at that pull request's head. Not reproduced on a running instance. Everything here existed before #169.

After #162 and #169, a Run's Project values are redacted in step logs, the analysis output, stop reasons, session replies and activity facts. These places still store or serve agent-written text as it is:

1. **Instance credentials in agent-written text.** The harness process holds `LITELLM_API_KEY`, `LANGFUSE_SECRET_KEY` and `LANGFUSE_PUBLIC_KEY`. A stop reason and a session reply are redacted for the Project's values only, not for these. An agent that writes one of them into a `Blocking condition:` line or into `reply.md` stores it in clear. Activity facts are redacted for both.
2. **The spec-gate verdict.** `gate_verdict.routed_with_verdict` attaches the verdict text (the step file's body) and its fields. It is stored as `attempt.verdict_text` and forwarded to the owner Runs of an initiative. `agent_failure.redacted` covers the reason, not the verdict.
3. **The Story file.** It is served by the Run files routes and the initiative workspace routes, and stored whole in the append-only `trajectory.story_file` column, which the trajectory export returns.
4. **A decryption failure loses an attempt's fact set for good.** The facts extractor now resolves the Project's values; when decryption fails it stores a `failed` set (no text leaks), which also drops the usage rows the budget figures read, and no sweep retries it. Unlikely: the walker would fail on the same key first.
5. Not checked: the failure line of `metrics.analyse`, the pull request notes, the Run summary, the retro file.

## To decide

- Item 3, the trajectory: redacting it changes what the trajectory records, which is one of the two data-capture paths. Proposal: redact at write, like the facts, and say so in the guide.
- Item 1 needs the instance's secret list in the step ports, or a redaction in the infrastructure writers. Proposal: in the writers, so the application layer never holds the instance's secrets.

Type / priority: defect, P3.
```

## Comments

### Comment by BeckyM-ai (COLLABORATOR), 2027-01-02T04:40:17Z

```text
One more place, from the review fix on #169: the `senior_answer` gate record keeps the senior's answer in its payload (`text`), because the build agent is resumed from it, and the Run detail returns that payload. The record's display text is redacted since #169; the payload is not. Closing it needs the resume to read the answer from somewhere the API does not serve, or the API to leave that payload field out.
```

### Comment by BeckyM-ai (COLLABORATOR), 2027-01-02T09:51:31Z

```text
Decision, Operator, 2027-01-02: the two proposals are accepted.

Scope of the fix:

- **Item 1.** Instance credentials are redacted in the infrastructure writers of stop reasons and session replies, so the application layer never holds the instance's secrets.
- **Item 2.** The spec-gate verdict text and its fields are redacted for the Project's values where they are stored and forwarded.
- **Item 3.** The Story file is redacted at write into `trajectory.story_file`, like the facts, and on the routes that serve it. The guide says so.
- **Item 5.** The places listed as not checked are checked, and redacted the same way where agent-written text is stored or served.
- **The `senior_answer` payload** (comment above): the stored payload stays as the resume needs it; the API redacts its `text` when it serves it, as the log readers do since #162.

Not in scope: item 4 (a decryption failure stores a `failed` fact set). It stays a known limit: the walker fails on the same key first.
```
