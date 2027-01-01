---
status: done
---

## Auto Run Result

Status: done

ANALYSIS.md written. The root cause is steps/agent_tail.py:220 (and agent_consult_senior.py:90), which calls record_attempt_spend on the stale ctx Run without locked=True. The fix is to pass locked=True at both callers. e2e: yes.
