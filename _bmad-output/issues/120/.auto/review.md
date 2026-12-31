---
status: done
---

## Auto Run Result

Status: done

Checks:

1. Root cause: `_step_ports`' `row.frame is None` early return (ANALYSIS.md's
   `walk_context.py:110-113`) is removed and every row is bound `FrameAnchors`. The tail's
   interactive branch addresses the second cause ANALYSIS.md names (`agent_tail.py:270`). The
   change has no special case for the test's inputs.
2. Reproduction: with the `backend-api/src` diff removed via a patch file, `repro.sh` gave
   10 failed, 4 passed. With the patch re-applied it gave 14 passed. The tree was restored
   exactly (`git status --short` unchanged).
3. Scope: 4 source files and 1 declared test revision. No formatting churn, no dependency, CI or
   config change, no stray file.
4. Test revision: only `test_walk_frame_anchors.py::test_a_row_outside_a_frame_is_handed_no_rule_and_no_anchors`
   changed, which ANALYSIS.md declares (issue #120, owner decision 2026-12-31). The 2 old
   assertions are replaced by 5 stricter ones, and the test is renamed and dated.
5. Rules: everything stays in `application/`, with no I/O imports. Lint (import-linter, test
   pairs) passes. Comments cite the dated ruling. No AGENTS.md or spine edit, as the owner
   required.
6. Edge cases:
   - not-run agent rows (planned, queued, skipped) are excluded from `declared`;
   - with no earlier commit the window starts at plan start;
   - `declared` is dropped on the interactive lane;
   - an empty `spec_folder` or `initiative_folder` adds no anchor (`build`).
   Out of scope per the owner: the push-time check and `test_globs` outside a loop.
7. `git diff dc490b30` touches only the 4 source files and the declared test. It does not touch
   conftest, fixtures, markers or runner config, and the repro file is unchanged.

Findings (observations, none fixed, none blocking):
- In-loop agent rows of an interactive Run now also use `check_interactive`. No shipped
  interactive template has a loop. Listed in PR.md under Not verified.
- `steps.list_for_run` is now read for every row. Its cost was not measured. Listed in PR.md.

Fixed: nothing; no defect within scope found.

Commands:
- `repro.sh`: 14 passed.
- `make lint`: exit 0.
- `make test`: exit 0. Backend 16269 passed, 2 skipped. Web-client 4068 passed. Dashboard 929
  passed.
