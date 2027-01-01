# fix: DEFECTS counter counted carry-over, nit and fenced bullets (#146)

## Defect

When a spec gate failed, the owner's first turn in the next round showed `N DEFECTS · <owner>`. N was the number of lines in the whole `gate-result.md` body that start with `- `. That included the bullets under `## Build carry-overs` and `## Nits`, which never fail a round, and bullets inside fenced code blocks in a finding. Because each round repeats the carry-overs and nits, N grew from round to round. When the gate wrote its defects in a form with no top-level bullets, such as headings, the label read `0 DEFECTS` on a failed gate.

## Root cause

`backend-api/src/orchestrator/application/rules/initiative_transitions.py:116-117` (on `origin/main`): `defect_count` counted every line starting with `DEFECT_PREFIX` (`"- "`) in the message. That message is the full gate body: `gate_verdict.py` stores it as `verdict_text`, `initiative_next.py` passes it on as the owner's `first_turn`, and `initiative_detail_steps.py:357` calls `defect_count` on it. The function did not read section headings or code fences, and it returned `0` where no count could be read.

## Fix

`defect_count` now returns `int | None` and walks the body's structure:

- lines between code fences (a line starting with three backticks) are skipped;
- an ATX heading whose text is `Build carry-overs` or `Nits` (case-insensitive) starts an excluded section, which ends at the next heading of the same or a higher level (new helper `heading_level`, new constant `NOT_DEFECT_SECTIONS`);
- only top-level `- ` bullets count, as before, so nested bullets still do not count;
- a count of 0 returns `None`. A failing gate always names at least one defect, so 0 means the count cannot be read from the text. The web-client already shows `DEFECTS · <owner>` with no number for `null`.

No caller, schema or contract changes: `Turn.defects`, `TurnOut.defects` and `contracts/openapi.json` already type the field `int | null`.

`backend-api/pyproject.toml`: the reproduction test file is added to the ruff `per-file-ignores` (`E501`, `PLR2004`) and to `[tool.ruff.format] exclude`. Hard rule 1 freezes that file, so it gets the same treatment as the earlier frozen test files listed there. This is a ruff-only change and does not affect pytest.

## Tests

- Reproduction: `backend-api/tests/unit/application/rules/test_initiative_defect_count.py`, run by `_bmad-output/issues/146/repro.sh`. With the production change reverted to `origin/main` it fails: 6 failed, 1 passed. The failures are carry-over and nit bullets, the section after an excluded one, fenced bullets, defects written as headings, the empty message, and a message of only carry-overs and nits. The passing case is nested bullets, which were already right. With the fix, all 7 pass.
- Existing test revised: `backend-api/tests/unit/application/rules/test_initiative_transitions.py::test_defects_are_the_lines_starting_with_a_dash_and_a_space`. Only the cases `("", 0)` and `("no bullets", 0)` changed, now expecting `None`. ANALYSIS.md declares this behaviour change: no countable bullet gives `null` (issue #146, § Expected). The new test file asserts the new rule more thoroughly. The case `("- a\n- b\nplain\n  - nested", 2)` is unchanged.
- End to end: new `backend-api/tests/e2e/test_initiative_gate_defect_count.py`. It uses a fixture gate result with 2 blocking bullets plus `## Build carry-overs` and `## Nits` sections, and asserts that the round-2 gate turn reads `(round, defects, owner) == (2, 2, "intake")`.
- `make lint`: passed. `make test`: passed (backend 16506 passed, 2 skipped, application and domain branch coverage 100 %; web-client 4083 passed; dashboard 929 passed).

## Not verified

- The new e2e case has not run against a stack. `make e2e` was attempted during the fix, but the `aio-e2e` backend container exited with code 127 at startup, before any test ran.
- Fences written with `~~~`, headings indented by 1 to 3 spaces, and headings with closing `#` characters (`## Nits ##`) are not recognised. The package's format does not use them, and no test covers them.
- A top-level `- ` line that the gate writes as a continuation of one finding still counts as a separate finding. Markdown reads it as a new list item too.
