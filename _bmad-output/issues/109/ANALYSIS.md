---
e2e: yes
---

# Issue #109 — a step closed in an earlier round reads `skipped` on the initiative page

## Symptom

On an initiative in round 2 or later, a `conversation` step of the spec workflow that was
closed (`done`) in an earlier round and is not named in the new round's `round_steps` shows
on the initiative page as status `skipped` with the line `not in this round`. Its `run_id`,
harness and model point at the new round's Run, which never ran it.

Present on this branch (origin/main, `7fe57b73`): `_holders` and `_conversation` in
`backend-api/src/orchestrator/application/use_cases/initiative_detail_steps.py` are as the
report describes; `git log -- …/initiative_detail_steps.py` shows no later change to the
holder selection (last touched by `8573693d`, run cost, and `6a9591aa`, run round/position),
and nothing in the read model calls `round_skips` or looks at `round_steps`.

How a round 2 Run gets such a row:

- `reopen_initiative` → `_create` sets `round_steps` to the reopened step plus every later
  conversation step not yet done (`application/rules/initiative_transitions.py:120-129`,
  `application/use_cases/initiative_reopen.py:171-177`); a gate fail does the same with the
  gate's owners (`application/use_cases/initiative_next.py:84-88`).
- The new Run plans every row of the template (AD-15 amended "The round"); at execute time
  the conversation executor ends each row outside the round as
  `skipped · not in this round`:
  `application/steps/conversation.py:74-75`
  ```python
  if round_skips(row, inputs):
      return StepResult(status="skipped", gate=row.gate, reason=NOT_IN_ROUND)
  ```

## Expected and actual

Initiative in round 2; spec Run R1 (round 1) closed `intake` (row `done`); `product` was
reopened, so R2 (round 2) has `round_steps: product` and its `intake` row is
`skipped · not in this round`.

| | Expected | Actual |
| --- | --- | --- |
| `intake.status` | `done` | `skipped` |
| `intake.line` | `closed <date> · round 1` (the round that closed it) | `not in this round` |
| `intake.run_id`, harness, model | R1's | R2's |
| `intake.files` | R1's files, not drafts | drafts (`draft = status != "done"`) |
| `intake.token`, `files_state` | `DON`, `done` | `DON`, `done` (unchanged: a non-forced skip already maps there) |
| `totals.items_done` | counts `intake` | does not count it |

## Root cause

`backend-api/src/orchestrator/application/use_cases/initiative_detail_steps.py:230-239`
picks the latest Run at the position holding *any* row the matcher accepts:

```python
def _holders(loaded: Loaded, index: int, match: object) -> tuple[Run | None, StepRun | None]:
    """The latest Run at `index` holding a row `match` accepts, and that row."""
    found: tuple[Run | None, StepRun | None] = (None, None)
    for run in sorted(
        (r for r in loaded.runs if r.initiative_position == index), key=lambda r: r.created_at
    ):
        row = next((r for r in loaded.rows[run.id] if match(r)), None)  # type: ignore[operator]
        if row is not None:
            found = (run, row)
    return found
```

and the conversation step calls it with a matcher that accepts the row whatever the round
did with it (`initiative_detail_steps.py:266-270`):

```python
run, row = _holders(
    loaded,
    at.index,
    lambda r: r.kind == CONVERSATION_KIND and conversation_step(r) == decl.id,
)
```

Every Run plans every conversation row, so the newest Run (R2) always "holds" `intake`, even
though R2 only planned it to skip it as outside its round. That is the first line where the
program does something other than it should: the round's skip row is taken as the step's
state, and R1's `done` row — the one that actually closed the step — is discarded.
`_row_status` (`initiative_detail_steps.py:214-227`) then maps R2's `skipped` through
`_ROW_STATUS` (`:69`, `"skipped": "skipped"`) and `strip_of` → `_strip_skipped`
(`application/rules/initiative_lines.py:165-169`) prints its reason, `not in this round`.

`_row_status` and the strip rules are correct for the row they are given; the defect is the
choice of row.

## Reproduction

- **Level:** unit (the use case is pure; `initiative_detail` reads only fakes).
- **File (new):** `backend-api/tests/unit/application/test_initiative_step_closed_in_earlier_round.py`,
  built on `tests/unit/application/initiative_read_world.py` (`ReadWorld`) with a spec
  sequence of two conversation steps (`intake`, `product`) plus the gate.
- **Setup:** `initiative(round=2)`; R1 at position 0, round 1, `done`, rows
  `intake` `done` (one ended turn, `ended_at` 2026-11-24) and `product` `done`;
  R2 at position 0, `initiative_round=2`, `status="needs_you"`,
  `inputs={"round_steps": "product"}`, rows `intake` `skipped` with reason
  `not in this round` and `product` `checkpoint`.
- **Failing assertions today:**
  - `intake.status == "done"` — today `"skipped"`;
  - `intake.run_id == R1.id` — today `R2.id`;
  - `intake.line == "closed 2026-11-24 · round 1"` — today `"not in this round"`.
- **Guard cases in the same file (pass today and after):**
  - a step R2 names in its round (`product`) still reads from R2 (`running`/`waiting for her`);
  - a round-skipped row with no earlier closed row of the step (e.g. the earlier round's row
    was left `checkpoint` in a cancelled Run, or no earlier Run holds it) still reads
    `skipped` · `not in this round` from R2;
  - a step closed in the current round reads `closed <date>` with no round suffix.
- **Strip rule case** (new file, e.g.
  `tests/unit/application/rules/test_initiative_lines_closed_round.py`):
  `strip_line(StripFact(status="done", ended_at=…, closed_round=1, file_names=("PRD.md",)))`
  `== "closed 2026-11-24 · round 1 · PRD.md"`; with `closed_round=None` unchanged.

## Fix

1. `initiative_detail_steps.py` — the conversation holder skips a Run's row that the Run's
   own round left out, when an earlier Run closed the step. Concretely: `_holders` hands the
   matcher the Run as well (`match(run, row)`), and `_conversation` passes a matcher that
   rejects `rules.conversation.round_skips(row, run.inputs)` rows *in favour of* the latest
   earlier row of the step that closed (`done`, or a forced `skipped`); if no earlier row
   closed, the round's skip row stands (it is then the truthful state). `round_skips` is the
   same pure predicate the executor uses to write the row, so the read model and the writer
   decide "outside the round" by one rule, not by matching the reason string. The gate
   matcher (`r.role == GATE_ROLE`) is unchanged: every round runs its gate.
2. The closing round on the line: `StripFact` (`application/rules/initiative_lines.py`) gains
   `closed_round: int | None = None`; `strip_of` (`initiative_detail_lines.py:175-213`) sets
   it to the holder Run's round when the status is `done` and that round is earlier than
   `loaded.initiative.round`; `_strip_done` appends ` · round {n}` after the date (before the
   file names) when it is set. No payload field is added — `run_id` already names the closing
   Run and `runs[]` carries its `round` — so `contracts/openapi.json` and `schema.d.ts` do not
   change.

This removes the cause (the wrong row is chosen) rather than the symptom (re-labelling a
`skipped` status): status, line, run_id, harness/model, files' draft flag and `items_done`
all follow from the corrected holder. One PR, `backend-api` only; no AGENTS.md rule or AD
changes (AD-15's "The round" already says the skip row is the round's, not the step's).

## Blast radius

**Callers of what changes**

- `_holders` — `backend-api/src/orchestrator/application/use_cases/initiative_detail_steps.py:244`
  (`_gate`, matcher signature only), `:266` (`_conversation`, new rule). No other caller.
- `_conversation` — `initiative_detail_steps.py:166` (`_step`). Reached from
  `detail_workflows` (`:85`) → `initiative_views.initiative_detail` →
  `api/routers/initiatives.py` (`GET /api/v1/initiatives/{id}`), the MCP initiative read
  (`infrastructure/mcp/tools.py`), and `initiative_totals` (`items_done`, `initiative_totals.py:105`).
- `round_skips` (called, not changed) — `application/rules/conversation.py:34`,
  `application/steps/conversation.py:74`.
- `strip_of` — `initiative_detail_steps.py:184`, `:246`, `:277`.
- `strip_line` / `StripFact` — `application/rules/initiative_lines.py:143`,
  `application/use_cases/initiative_detail_lines.py:191-192`; tests
  `tests/unit/application/rules/test_initiative_lines_detail.py:81`.
- `_strip_done` — `initiative_lines.py:153`, in `_STRIP_RULES` (`:222`).
- web-client renders `line`/`status` of the initiative detail as served; its own `skipped`
  handling (`src/islands/StepDetail.tsx:190`, `src/components/run/StepsTable.tsx:98`,
  `src/lib/run/steps-tab.ts:86`, `src/lib/run/detail.ts:261`) is the Run page's per-row view,
  not this read model — unaffected.

**Existing tests that pin the behaviour, and what the fix does to them**

Unit (`backend-api/tests/unit`, `make test`):

- `application/test_initiative_detail_steps.py::test_a_conversation_row_status_maps_to_the_step_status[skipped-skipped]`
  — one Run, no `round_steps`: `round_skips` is false → **unchanged**.
- `application/test_initiative_detail_steps.py::test_turns_run_round_one_then_round_two_each_in_order`
  — round-2 row `running`, no `round_steps` → holder stays R2 → **unchanged**.
- `application/test_initiative_detail_page.py::test_ac7_two_rounds_of_a_step_are_two_sessions_and_two_runs`
  — round-2 row `checkpoint`, no `round_steps` → harness/model still R2's → **unchanged**.
- `application/test_initiative_detail_page.py::test_ac2_owners_and_operator_turns` — R2 has
  `round_steps` but no rows → no holder change → **unchanged**.
- `application/test_initiative_detail_page.py::test_ac8_files_state_and_token_follow_the_step_status`,
  `::test_ac8_a_cancelled_initiative_cancels_the_steps_that_were_to_run` — forced skip in a
  single Run → **unchanged**.
- `application/test_initiative_detail_reopen.py` (3 tests) — round-2 row `running`, no
  `round_steps` → **unchanged**.
- `application/rules/test_initiative_lines_detail.py::test_strip_line` (cases
  `closed 2026-11-24 · PRD.md, UX.md`, `closed 2026-11-24`, `closed`, `merged 2026-11-24`,
  `not in this round`) — `closed_round` defaults to `None` → **unchanged**.
- `application/test_initiative_step_parts.py` (`forced(...)` with `not in this round`) —
  `forced` is not changed → **unchanged**.
- `application/test_conversation_rules.py` (`round_skips`) — predicate not changed →
  **unchanged**.
- `test_initiative_totals.py` — round-2 cases are cost/duration; none holds a round-skipped
  row → **unchanged**.
- `test_initiative_detail_schemas.py` — no schema change → **unchanged**.

E2E (`backend-api/tests/e2e`, `make e2e-api`):

- `test_initiative_reopen.py::test_reopen_of_a_later_step_skips_the_rows_outside_the_round`
  — asserts the *Run* detail row (`walked["steps"]`) is `skipped`; the row is still written so
  → **unchanged**.
- `test_initiative_reopen.py::test_reopen_cancels_the_parked_run_and_walks_round_two_to_the_step_with_the_reason`
  — reopens the step itself (in the round) → **unchanged**.
- `test_conversation_stop.py::test_a_round_skips_the_rows_it_does_not_name_and_opens_its_own_with_the_first_turn`
  — Run detail row reason → **unchanged**.
- `test_initiatives.py::test_start_next_forces_the_next_conversation_step_and_never_the_gate`
  — forced skip in one Run, initiative detail `("skipped","SKP")` → **unchanged**.
- `test_initiative_workspace_reads.py::test_the_totals_count_the_steps_before_a_build_run_and_needs_you_follows_the_status`
  — compares `items_done` with the `done` steps of the same read; both move together →
  **unchanged**.

web-client unit (vitest) and e2e (playwright, `make e2e-ui`): no test asserts
`not in this round` or the initiative step's `skipped` after a reopen → none pinned.

**Declared behaviour changes:** none to an existing test. New behaviour (issue #109, P3,
2026-12-25): a conversation step that an earlier round closed and the current round leaves
out reads `done` from the Run that closed it, line `closed <date> · round <n>`; covered only
by new test files.

Search: backend unit + e2e (pytest), web-client unit (vitest) + e2e (playwright), src trees
for `_holders`, `_conversation`, `_row_status`, `round_skips`, `round_steps`, `NOT_IN_ROUND`,
`not in this round`, `strip_of`, `strip_line`, `StripFact`, `_strip_done`, `"skipped"`,
`initiative_detail`, `items_done`; 12 callers, 22 tests.

## End to end

`e2e: yes`. The defect is reachable through the API: `POST /api/v1/initiatives/{id}/reopen`
then `GET /api/v1/initiatives/{id}`. The backend e2e suite (`make e2e-api`,
`backend-api/tests/e2e`, hub fixtures of `test_initiative_reopen.py`) can show it: close
`intake` with `step_close`, park on `product`, reopen `product`, wait for round 2 to park on
`product`, and assert the initiative detail's `intake` step is `done` with its `run_id` the
round-1 Run (today `skipped`). New file, e.g.
`backend-api/tests/e2e/test_initiative_step_closed_in_earlier_round.py`, on a fixture
template the test owns (hard rule 6: no shipped-template content pinned).

## Ignored from the issue

Nothing. The issue asks for no tool, credential, test, CI or rule change and no command;
its "regenerate the contract if a field is added" is conditional and does not apply (no field
is added).
