---
number: 109
title: "Initiative page: a step not reopened in a later round reads skipped"
state: "open"
labels: ["issue-bugfix", "P3"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/109"
created_at: "2026-12-25T21:26:02Z"
updated_at: "2026-12-25T21:26:02Z"
fetched_at: "2026-12-31T23:38:07.820047Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
Split from #93, item A8. Triage 2026-12-25, main 33983a0e.

On an initiative in round 2 or later, a step that was closed in an earlier round and not reopened reads "skipped": `application/use_cases/initiative_detail_steps.py` takes the latest Run holding a matching row (`_holders`, 230-239) and maps that Run's `skipped` row to skipped (`_row_status`, 214-227).

**Expected:** the step reads as closed, with the round that closed it, not as skipped.

**Scope:** the read model of the initiative detail and what the page shows for such a step. If a field is added to the payload, the contract is regenerated (`make openapi`).

Defect (misleading display), P3. The use case is pure: a unit test can reproduce it.
```

## Comments

(no comments)
