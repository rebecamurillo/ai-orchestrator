---
number: 146
title: "Initiative stop: the DEFECTS counter counts every bullet of the gate result, nits and carry-overs included"
state: "open"
labels: ["bug", "issue-bugfix", "P3"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/146"
created_at: "2027-01-01T10:56:53Z"
updated_at: "2027-01-01T10:56:53Z"
fetched_at: "2027-01-01T13:47:07.949292Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
Split out of #116 (item C5), checked against main 808ec9a3.

## What happens

When a spec gate fails, the initiative page shows the stop of each owner step with a label such as `7 DEFECTS · tech`. The number matches nothing in the gate's own report.

`defect_count` (`backend-api/src/orchestrator/application/rules/initiative_transitions.py:116-117`) counts every line of the message that starts with `- `. The message is the whole gate result text, passed as the first turn of the round (`application/use_cases/initiative_next.py`, `_fail`; read at `application/use_cases/initiative_detail_steps.py:357`). So every bullet is counted: nits, carry-overs, and bullets inside the text of one finding.

The label is built in `web-client/src/lib/initiative/stops.ts:169`. It already handles `defects: null` and then shows `DEFECTS · <owner>` with no number.

## Expected

- For a gate result written in the format the shipped package asks for (`deploy/package`), the number equals the number of defects the gate reports: its blocking findings.
- A bullet that is not a defect is not counted: a nit, a carry-over, a nested bullet, a bullet inside the text of a finding.
- When the count cannot be read from the text, `defects` is `null`, and the label shows no number. A wrong number is worse than none.
- No change to what the gate writes, to the first turn's text, or to the package's text.

## Out of scope

- One message per owner with only that owner's defects (dropped from #116: new behaviour).
- Any change to the gate's verdict or routing.

Note for the fix: no test may pin shipped template or package content. Test the counter with gate result texts written in the test itself.

Type / priority: defect, P3.
```

## Comments

(no comments)
