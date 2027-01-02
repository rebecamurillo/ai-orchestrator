---
status: blocked
---

## Auto Run Result

Status: blocked
Blocking condition: Product decision needed — GET /runs/{id}/files feeds the Operator's editor, which PUTs the whole content back, so redacting the Story file "on the routes that serve it" would commit the redaction marker over Project values on save; choose refuse-on-save, restore-on-save, redact read-only readers only, or a read-only redacted view (ANALYSIS.md § Blocking decision).

## Human Answer

2027-01-02T10:29:35.193552Z · operator

Lead's answer (orchestrator-lead, for the Operator). Take option (c). The words 'and on the routes that serve it' in the decision comment were the lead's wording, not the Operator's; the Operator's accepted proposal is 'redact at write, like the facts, and say so in the guide'. So: (1) the Story file is redacted at write into trajectory.story_file, as decided. (2) The read-only readers (trajectory export, step detail, initiative and by-epic reads) redact at read, as the log readers do since #162. (3) The editor route, GET and PUT /runs/{id}/files, stays as it is: it serves and saves the file as it is in the worktree. No new refusal, no merge rule, no read-only view, no web-client change. Reason: the file sits in clear in the worktree and on the pushed branch anyway, the route is the Operator's own, and a redacted read would make a save commit the marker over the value. (4) The guide says so in one or two sentences: the file editor shows a worktree file as it is; the trajectory and the read-only reads are redacted. Everything lands in this one pull request, items 1 and 2 and the senior_answer payload included, as ANALYSIS.md already settles them. In the pull request's 'Not verified' section, name the editor route as a place that still serves agent-written text as it is, by decision.
