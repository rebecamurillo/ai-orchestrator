---
number: 41
title: "Budget check uses a different spend figure from the one shown on the Run"
state: "open"
labels: ["enhancement", "issue-improvement", "P3"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/41"
created_at: "2026-11-29T20:07:58Z"
updated_at: "2027-01-01T11:01:38Z"
fetched_at: "2027-01-01T16:33:33.766857Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
## What happens
On 1.0.0-beta.6, a Run parks on budget with `alert.reason` "budget $106.23 / $100.00", while `spend_usd`, `detail.cost.spent_usd` and the sum of all attempt costs all read $50.27. The figure the budget check uses is about twice the one every read shows, so a park cannot be predicted, and a raise sized from the shown spend can be too small.

## Likely cause (inferred from the figures, code not read)
Related to #32. The shown attempt costs look per turn, except the attempts marked `cost_provisional`, which look session-cumulative. The budget check appears to sum the session-cumulative cost of every turn:

| Conversation | Attempt costs shown (last or marked one provisional*) | Running totals summed |
|---|---|---|
| 1 | 0.37, 0.49*, 0.02 | 1.38 |
| 2 | 0.51, 0.10, 0.37, 0.71, 0.14 | 5.62 |
| 3 | 7.36, 0.82, 4.85, 2.84, 1.40, 17.72* | 79.44 |
| 4 | 1.39, 1.58, 2.95, 6.65* | 16.93 |

(Provisional values are taken as the running total itself, not added to it.) That gives about $103.4, against $106.23 at the check. The remaining gap is unexplained.

## Expected
- The check and the shown spend use one figure, or the alert says why they differ.
- `budget_raise` validates against the figure the check uses.

## To confirm
- Whether PR #38 fixes the check's figure as well as the recorded one.
- Whether a Run already over on the old counter stays over after an upgrade.
- Why some attempts on these conversations stay provisional.
```

## Comments

### Comment by BeckyM-ai (COLLABORATOR), 2026-11-29T20:08:39Z

```text
Cause, read from the code (not reproduced on a live Run).

The two figures are different by design, and one of them carries the bug of #32.

- **Shown spend** (`spend_usd`) is the sum of each attempt's `cost_usd`. Once the gateway has settled an attempt, that is the gateway's figure, which is per invocation. A provisional attempt carries the harness figure.
- **The check** reads `gate_spend_usd` (`application/rules/budget.py`), which `use_cases/spend_figures.py::figures_of` builds as the sum, per attempt, of the higher of the settled gateway figure and the harness money figure.
- On a resumed claude turn the harness money figure is the whole session's cost so far (#32). The higher of the two is then the session-cumulative figure on every resumed turn, so the check sums running totals. That matches the reconstruction in this issue.

Answers to the three questions:

1. **Does PR #38 fix the check's figure?** Yes, for attempts recorded after it: both sources of the harness money figure (the attempt-end usage and the facts) become per invocation.
2. **Does a Run already over stay over after an upgrade?** Yes. The figure is recomputed from stored reads and facts, which are append-only and keep the cumulative values. Such a Run needs a raise above the figure in the alert.
3. **`budget_raise` validation.** It already compares against the check's figure (`rules/signals_table.py`), and the refusal names that figure.

Not explained here: why some attempts stay provisional, and the gap between the reconstruction and the alert's figure.

Left for the operator to decide: the check's figure is not in any Run payload, only in the alert sentence. Exposing it would be an API change.
```

### Comment by BeckyM-ai (COLLABORATOR), 2026-12-25T21:25:00Z

```text
Triage 2026-12-25, against main 33983a0e.

**State:** partly fixed. The cause seen (a resumed claude turn priced at the whole session's cost) is fixed by #38 for attempts recorded after it.
**Remaining, by design:** the budget gate sums, per attempt, the higher of the gateway and harness figures (`application/use_cases/spend_figures.py:104-140`), while the displayed spend is gateway-first; the gate figure is in no Run payload, so a budget stop cannot be predicted from the screen (#97 shows one).
**Decision needed:** expose the gate figure on the Run (an API contract addition). Recommended: yes, one field beside `spend_usd`.
**Type / priority:** improvement, P3.
```

### Comment by BeckyM-ai (COLLABORATOR), 2027-01-01T11:01:36Z

```text
Decision 2027-01-01 (Operator, on the lead's recommendation): expose the figure the budget check uses as one read-only field on the Run, beside `spend_usd`. The budget rule does not change.

**State on main (808ec9a3):** the two figures are still different by design.
- Shown spend: `run.spend_usd` is the sum of each attempt's `cost_usd` (`application/use_cases/spend.py:188-211`). A settled attempt carries the gateway figure. An unsettled one carries the harness figure (`spend.py:146-171`).
- Budget figure: `rules/budget.py:26-28` reads `run.gate_spend_usd`. This is the sum, per attempt, of the higher of the settled gateway figure and the harness money figure (`use_cases/spend_figures.py:104-143`). `budget_raise` validates against the same figure (`rules/signals_table.py:145`).
- They still differ when an attempt's harness figure is above its settled gateway figure. They also differ after `reread_gateway_for_run`, which updates the gate columns but not `spend_usd` (`spend.py:115-132`). Runs with attempts stored before #38 keep their cumulative values.
- `gate_spend_usd` is a stored column (`domain/entities/run.py:71`) but no API payload carries it. `RunSummaryOut` has `spend_usd` only (`api/schemas/runs.py:127`, `:160`).

**Expected**
- `RunSummaryOut` gains `gate_spend_usd: MoneyStr`, filled from `run.gate_spend_usd`, next to `spend_usd`. Through inheritance it is also on the detail's `run` field (`RunDetailSummaryOut`, `api/schemas/run_views.py:106`).
- `contracts/openapi.json` and `web-client/src/api/schema.d.ts` are regenerated in the same change.
- Test: a Run whose attempt has harness money above its settled gateway figure returns two different values in `spend_usd` and `gate_spend_usd`. A Run with no attempts returns zero for both, in the existing `MoneyStr` format.

**Out of scope**
- No change to how either figure is computed, to the budget rule, to `budget_raise`, or to the alert text.
- No web-client display change. This includes the budget-raise field's pre-filled value (`web-client/src/lib/run/budget.ts:35-41`).
- Why some attempts stay provisional, and the gap seen in the first report.

Ready for `issue-improvement`.
```
