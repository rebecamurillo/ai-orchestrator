---
status: done
---

## Auto Run Result

Status: done

Root cause as ANALYSIS.md names it: `walk_context.py::_step_ports` returned early for
`row.frame is None`, so rows outside a loop got no AD-17 rule and an empty anchor set.

### Files changed

- `backend-api/src/orchestrator/application/use_cases/walk_context.py` — the early return is
  gone and every row is bound the rule. Outside a loop, the conversation lookup reads the
  Run's rows. A `git.commit` row is handed `commit_declared(...)`. The outdated
  `bmad.install` docstring is replaced by a dated line (issue #120, owner decision 2026-12-31).
- `backend-api/src/orchestrator/application/use_cases/walk_frame.py` — `frame_anchors` takes
  `talk_rows` (defaults to `frame.rows`) and `declared` (set to `()` on the interactive lane).
  New pure helper `commit_declared(rows, row)` returns the `writes` of the `agent` rows that
  ran (status not planned, queued or skipped) between the previous `git.commit` and this row,
  in plan order.
- `backend-api/src/orchestrator/application/rules/protected_paths.py` — `FrameAnchors.declared`
  field (default `()`). On the auto lane, `check` excludes `(*accepted, *declared)`. Option (b).
- `backend-api/src/orchestrator/application/steps/agent_tail.py` — `protected` uses
  `check_interactive(changes, anchors, accepted + declared, allowed=())` when the bound rule
  is an interactive `FrameAnchors`. The auto lane keeps the plain `check`.
- `backend-api/tests/unit/application/test_walk_frame_anchors.py` — revised the one test that
  Blast radius declares: `test_a_row_outside_a_frame_is_handed_no_rule_and_no_anchors` is now
  `test_a_row_outside_a_frame_is_handed_the_runs_rule_and_anchors`, naming issue #120 and the
  owner decision of 2026-12-31. Its two old assertions (`protected_paths is None`,
  `anchors == frozenset()`) are replaced by five: a `FrameAnchors` with the exact spec-folder
  anchors, no ranges, not interactive, no `declared`, and the same anchors on `RunEnvironment`.

Not edited: `repro.sh`, `repro-files.txt`, `test_anchors_outside_a_loop.py`, any AGENTS.md,
the spine. No e2e case was added because ANALYSIS.md says `e2e: no`.

For PR.md, the sentence for hard rule 1 / AD-17 about the auto-lane `git.commit` exemption is
still pending. The lead adds it on the pull request once the owner approves its wording.
Quote the owner decision from ANALYSIS.md there.

### Commands

- `sh _bmad-output/issues/120/repro.sh`: passed, 14 tests. All 14 failed or were unverified before the fix.
- `uv run pytest tests/unit` (backend-api): 16269 passed, 2 skipped. The first run before the revision failed only on the declared test above.
- `make lint`: exit 0 (ruff, mypy, import-linter, eslint, prettier, tsc, test pairs, env check).
- `make test`: exit 0. Backend 16269 passed, 2 skipped. Web-client 4068 passed. Dashboard 929 passed. Coverage thresholds held.
- `git diff --stat dc490b30 -- <repro files>`: empty, so the reproduction files are unchanged.
