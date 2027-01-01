---
status: done
---

## Auto Run Result

Status: done. `make lint`, `make test` and the reproduction pass. `make e2e` was started but ran no test: the stack's backend container exited at startup.

### Fix (root cause as ANALYSIS.md names it, confirmed)

`backend-api/src/orchestrator/application/rules/initiative_transitions.py`: `defect_count` now returns `int | None`. It skips lines inside code fences. It also skips lines under an ATX heading `Build carry-overs` or `Nits` (case-insensitive) until the next heading of the same or a higher level. It counts only top-level `- ` bullets, as before, and returns `None` for zero. No caller changes, because `Turn.defects`, `TurnOut.defects` and the OpenAPI type are already `int | null`.

Known limit: a top-level `- ` line that the gate writes as a continuation of one finding still counts as a separate finding. Markdown reads it as a new list item too.

### Files changed

- `backend-api/src/orchestrator/application/rules/initiative_transitions.py`: the fix.
- `backend-api/tests/unit/application/rules/test_initiative_transitions.py`: the declared behaviour change, Blast radius item 1. Only `("", 0)` and `("no bullets", 0)` changed, now expecting `None`, and the parameter type became `int | None`. A comment names issue #146 and the date 2027-01-01. Expect an AD-17 `protected_path` park on this file; the senior said it goes to its own review.
- `backend-api/tests/e2e/test_initiative_gate_defect_count.py` (new, because ANALYSIS.md says `e2e: yes`): its failing gate result has 2 blocking bullets plus `## Build carry-overs` and `## Nits` sections with bullets. The test asserts the round-2 gate turn reads `(2, 2, "intake")`.
- `backend-api/pyproject.toml`, as the senior reviewer instructed: the `[tool.ruff.lint.per-file-ignores]` entry `"tests/unit/application/rules/test_initiative_defect_count.py" = ["E501", "PLR2004"]` with an issue #146 comment, and the same path added to `[tool.ruff.format] exclude`, with an issue #146 line in that comment. The reproduction file itself is untouched.

### Commands

- `sh _bmad-output/issues/146/repro.sh`: passed, 7 tests.
- `make lint`: passed, exit 0.
- `make test`: passed, exit 0.
  - backend: 16506 passed, 2 skipped; domain and application branch coverage is 100 %;
  - web-client: 4083 passed;
  - dashboard: 929 passed.
- `make e2e`: **failed before any test ran**, exit 2. No `aio-e2e` stack was running beforehand, so the target's `down -v` took nothing offline. The image built, postgres came up healthy, then `container aio-e2e-backend-api-1 exited (127)` and the target's trap removed the stack. So the new e2e case, `test_initiative_gate_defect_count.py`, has **not** run against a stack. This change does not touch the image, compose files or startup. I did not investigate the exit-127 startup failure, which is outside this issue.
