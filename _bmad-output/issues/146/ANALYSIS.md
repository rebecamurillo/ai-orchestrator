---
e2e: yes
---

# Issue #146: the DEFECTS counter counts every bullet of the gate result

## Symptom

When a spec gate fails, the round that follows gives each owner step the gate's body as its
first turn. The initiative page labels that turn `N DEFECTS · <owner>`. N is the number of
lines in the whole `gate-result.md` body that start with `- `. That includes the bullets under
`## Build carry-overs` and `## Nits`, which the package says never fail a round, and the
top-level bullets inside the text of one finding. So N does not match the number of blocking
defects the gate reports.

## Expected and actual

| | Expected (issue #146) | Actual on this branch (origin/main a6aa9f893) |
| --- | --- | --- |
| Gate result in the package's format: frontmatter, then the blocking defects per owner, then `## Build carry-overs`, then `## Nits` | `defects` = number of blocking findings | `defects` = blocking bullets + carry-over bullets + nit bullets |
| Nested (indented) bullet | not counted | not counted (already right: `startswith("- ")` misses indented lines) |
| Bullet inside a fenced code block in a finding | not counted | counted |
| No countable defect in the text (for example, defects written as headings or numbered items) | `defects: null`, label `DEFECTS · <owner>` with no number | `defects: 0`, label `0 DEFECTS · <owner>` |

The gate's text, the first turn's text and the package text do not change (issue § Expected, last point).

## Root cause

`backend-api/src/orchestrator/application/rules/initiative_transitions.py:116-117`:

```python
def defect_count(message: str) -> int:
    return sum(1 for line in message.splitlines() if line.startswith(DEFECT_PREFIX))
```

with `DEFECT_PREFIX = "- "` at `initiative_transitions.py:37`.

This is the first line that does something other than it should. It treats the message as a
flat list of defects, but the message is the whole body of `gate-result.md`:

- `application/steps/gate_verdict.py:67`: `text = (body(story_text) or "")[:VERDICT_TEXT_MAX]...` stores the full body as `verdict_text`;
- `application/use_cases/initiative_next.py:72`: `_fail(ctx, advance, listed, verdict.text)` passes that body on as `first_turn`;
- `application/use_cases/initiative_gate_turns.py:38-47` marks the first session turn of each owner whose `first_turn` equals a gate's `verdict_text` as a gate turn;
- `application/use_cases/initiative_detail_steps.py:357`: `defects=defect_count(attempt.message) if from_gate else None`.

The shipped package asks the gate for more than blocking defects in that body
(`deploy/package/templates/initiative-1-spec.yaml:264-276`, `deploy/package/procedure/chain.md`
§ Step 7.1): "list them under `## Build carry-overs` and `## Nits` whatever the verdict,
repeating unchanged those of the last gate commit's gate-result.md", and "followed by the
blocking defects of each owner in the body". Because `defect_count` never looks at section
headings or fences, every carry-over and nit bullet is added to the count. The carry-overs and
nits also build up from round to round, because each round repeats them. It also returns `0`
rather than `None` when nothing countable is found. `web-client/src/lib/initiative/stops.ts:169`
already shows `DEFECTS · <owner>` with no number for `null`, so the label is only as good as
the backend's number.

The preflight path (`initiative_next.py:108`, `"\n".join(defects)` of `check: text` lines) is
not affected: that text never equals a gate's `verdict_text`, so `gate_turns` does not mark it
as a gate turn and its `defects` is already `None`.

## Reproduction

- **Level:** unit. `defect_count` is a pure function in `application/rules/`, and the issue
  says to test it with gate-result texts written in the test itself. No shipped template or
  package content may be pinned (root AGENTS.md hard rule 6).
- **New file:** `backend-api/tests/unit/application/rules/test_initiative_defect_count.py`.
- **Failing assertions (today):**
  - ```python
    text = (
        "# Round 1\n\n## tech\n- contract field `id` read as `uuid`\n- command without record\n\n"
        "## Build carry-overs\n- 1-2 AC3: ... test `test_x`\n- 2-1 AC1: ...\n\n"
        "## Nits\n- 1-1: wording\n"
    )
    assert rules.defect_count(text) == 2      # today 5
    ```
  - a finding with a fenced block holding `- x` lines counts as one (today it counts each fenced bullet too);
  - `assert rules.defect_count("### D1 contract\nbody\n") is None` (today `0`);
  - `assert rules.defect_count("") is None` (today `0`).
  - Kept (passes today and after): `"- a\n- b\nplain\n  - nested"` → `2`.

## Fix

In `initiative_transitions.py`, change `defect_count(message: str) -> int` to
`defect_count(message: str) -> int | None`:

1. Walk the lines and track fenced code blocks (a line starting with a code fence opens or
   closes one). Lines inside a fence never count.
2. Track ATX headings. A heading whose text (case-insensitive, trimmed) is `Build carry-overs`
   or `Nits` starts an excluded section. The section ends at the next heading of the same or a
   higher level. Lines inside an excluded section never count. The two heading names become
   module constants next to `DEFECT_PREFIX`.
3. Count only top-level bullets, that is lines starting with `DEFECT_PREFIX` at column 0, as
   today. Nested (indented) bullets stay uncounted.
4. Return `None` when the count is 0. A `fail` verdict always names at least one blocking
   defect, so 0 means the defects are written in a form the counter cannot read, and a wrong
   number is worse than none (issue § Expected, third point).

`initiative_detail_steps.py:357` needs no change: `Turn.defects` is already `int | None`
(`initiative_view_types.py:101`), the API schema `TurnOut.defects` is `int | None`
(`api/schemas/initiative_detail.py:89`), and `contracts/openapi.json` already types it
`integer | null`. So there is no contract drift and no `pnpm gen:api`. The web-client label already
handles `null`.

This removes the cause and not only the symptom: the counter now reads the body's structure
(the sections the package defines, and fences) rather than every `- ` line. Known limit,
inherent to free text and to be stated in the hand-back: a top-level `- ` line that the gate
writes as a continuation of a finding's text, rather than nested or fenced, is
indistinguishable from a new finding and is still counted. Markdown itself reads it as a new
list item.

The change stays in `application/` (pure, no I/O). It changes no AD-n decision or AGENTS.md
rule and fits one small pull request. `initiative_transitions.py` is 129 lines, far under the
400-line limit. `application/` must keep 100 % branch coverage, and the new test file covers
every branch: fence open and close, an excluded heading, a heading that closes the exclusion,
a nested bullet, and zero → `None`.

## Blast radius

**Callers of what the fix changes** (`defect_count`, `DEFECT_PREFIX`):

- `backend-api/src/orchestrator/application/use_cases/initiative_detail_steps.py:19`: import of `defect_count`.
- `backend-api/src/orchestrator/application/use_cases/initiative_detail_steps.py:357`: `defects=defect_count(attempt.message) if from_gate else None`. The target is already `int | None`, so this line is unchanged.
- `backend-api/src/orchestrator/application/rules/initiative_transitions.py:117`: the only use of `DEFECT_PREFIX`.
- The value then flows, unchanged in type, through `api/schemas/initiative_detail.py:89,107` to `web-client/src/lib/initiative/stops.ts:169` (`defectsEyebrow`).

**Existing tests that pin the behaviour:**

1. `backend-api/tests/unit/application/rules/test_initiative_transitions.py::test_defects_are_the_lines_starting_with_a_dash_and_a_space`
   (parametrized, lines 150-156):
   - case `("- a\n- b\nplain\n  - nested", 2)`: **unchanged**, 2 top-level bullets and no excluded section.
   - cases `("", 0)` and `("no bullets", 0)`: **declared behaviour change**. Old: no countable bullet gives `0`. New: it gives `None` (issue #146, § Expected, "When the count cannot be read from the text, `defects` is `null`"). Revise exactly these two expected values to `None`. The revised test names issue #146 and its date, and the new test file asserts the new rule more thoroughly than the old test did (hard rule 1). The dispatched agent lets the AD-17 `protected_path` park bring this diff to the Operator.
2. `backend-api/tests/unit/application/test_initiative_gate_turns.py::test_the_first_turn_of_an_owner_in_a_gate_round_is_the_gates`
   (`VERDICT = "- the epics lack an owner\n- SPEC.md has no constraints\nplain line"`, expects `defects == 2`): **unchanged**. There are 2 top-level bullets and no carry-over or nit section.
3. `backend-api/tests/unit/application/test_initiative_gate_turns.py::test_a_round_without_a_matching_first_turn_keeps_operator_turns`: **unchanged**, because operator turns get `defects: None` before the counter is called.
4. `backend-api/tests/unit/application/test_initiative_detail_page.py` (line 141, operator turns `defects is None`): **unchanged**, same reason.
5. `backend-api/tests/unit/test_initiative_schemas.py` (line 145, `"defects": None`) and `backend-api/tests/unit/test_initiative_detail_schemas.py` (line 52, `"defects": 4`): **unchanged**. They test schema mapping of a given value, not the counter.
6. e2e-api `backend-api/tests/e2e/test_initiative_advance.py`, the fail-gate scenario (asserts `(round, defects, owner) == (2, 2, "intake")` at line 554, with `FAIL_GATE` at lines 82-86 holding two top-level bullets and no sections): **unchanged**, still 2.
7. web-client unit `web-client/tests/unit/initiative-stops-lib.test.ts` › `defects eyebrow, gate agent and attribution` (lines 250-255, `2 DEFECTS · OWNER TECH` and `DEFECTS · OWNER UX` for `null`): **unchanged**, because the frontend is not touched.
8. web-client e2e stub `web-client/tests/e2e/stub-backend.mjs:139` (`defects: null`) and `web-client/tests/unit/conversation-fixtures.ts:11`: fixtures only, **unchanged**.
9. `web-client/tests/unit/workspace-state.test.tsx:177` and `workspace-island.test.tsx:225` (`'gate failed: 2 defects'`): a reason string unrelated to `defect_count`, **unchanged**.

No skipped, fixme or xfail test names the counter or the defects field.

Search: backend unit (`backend-api/tests/unit`), backend e2e-api (`backend-api/tests/e2e`), web-client unit (`web-client/tests/unit`), web-client e2e (`web-client/tests/e2e`, playwright), `web-client/src`, `dashboard/src`, `backend-api/src`, `contracts/openapi.json` for `defect_count`, `DEFECT_PREFIX`, `defects`, `DEFECTS`, `defectsEyebrow`, `verdict_text`, `first_turn`, `skip|fixme|xfail`; 2 callers (1 import + 1 call of `defect_count`, 1 use of `DEFECT_PREFIX`), 11 tests (1 revised, 10 unchanged).

## End to end

`e2e: yes`. The defect can be reached through the API: `GET /api/v1/initiatives/{id}` returns
the gate turn's `defects`. The repository has an end-to-end suite, `make e2e-api` (httpx
scenarios in `backend-api/tests/e2e`, run in the disposable `aio-e2e` stack by `make e2e`).
It already drives a failing gate to a round-2 gate turn (`test_initiative_advance.py`, the
fail-gate scenario).

The e2e case needs its own fixture gate result. It goes in a new e2e test file or a new test
in a new file, not a revision of the existing one. The text has two blocking bullets, a
`## Build carry-overs` section and a `## Nits` section with bullets, and the test asserts
`defects == 2` on the round-2 gate turn. It uses the test's own fixture package, never shipped
package content. A web-client e2e is not needed, because the UI already renders both the
number and `null`.

## Ignored from the issue

Nothing needed ignoring. The issue asks for no command, credential, tool, CI, rule or workflow
change. Its "Note for the fix" (no test may pin shipped template or package content) repeats
root AGENTS.md hard rule 6, and this analysis follows that rule because AGENTS.md sets it, not
because the issue asks. The two out-of-scope items (one message per owner, and any change to
the verdict or routing) are not part of this analysis.
