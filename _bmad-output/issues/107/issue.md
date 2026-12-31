---
number: 107
title: "After budget_raise on a blocked stop, the signal response omits answer from the admitted signals"
state: "open"
labels: ["issue-bugfix", "P3"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/107"
created_at: "2026-12-25T21:25:59Z"
updated_at: "2026-12-25T21:25:59Z"
fetched_at: "2026-12-31T20:21:05.687823Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
Split from #46, part (a). Triage 2026-12-25, main 33983a0e.

After `budget_raise` on a Run stopped `blocked`, #47 restores the stop's own reason, but the response of the signal POST does not list `answer` among the admitted signals, while the Run's own read does. A client that follows the response believes the Run cannot be answered.

**Expected:** the response of the signal POST carries the same admitted signals as a read of the Run made right after it.

**Scope:** this response only. Re-dispatching after the raise, `retry` on `blocked` and a minimum-budget guard stay in #46.

Defect, P3. A unit test can reproduce it.
```

## Comments

(no comments)
