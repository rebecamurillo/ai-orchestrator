---
status: blocked
---

## Auto Run Result

Status: blocked. The fix is in place and green everywhere except one assertion of the
reproduction, which no code change can satisfy.

The root cause in ANALYSIS.md is right, and the planned fix is implemented with one naming
change (see below). A `git.merge` row on a branch the catch-up left diverged now writes
`diverged: not fast-forwarded to origin/{branch}, left as it is` to its step log. Status,
reason, park and `output_ref` are unchanged, and the conflict path makes no new call.

### Why blocked

`backend-api/tests/unit/test_git_merge_diverged_log.py:141`,
`assert diverged_lines(ctx) == [DIVERGED_LINE]` in
`test_a_merge_on_a_diverged_branch_logs_one_diverged_line_and_stays_done`, can never hold:

- `diverged_lines` keeps every log line that contains the substring `diverged`.
- pytest names `tmp_path` after the test, truncated to 30 characters:
  `.../test_a_merge_on_a_diverged_bra0/...`.
- The step log has always named the worktree path in each recorded call
  (`> head_sha <path>`, `> merge <path> spec/example`). The existing
  `tests/unit/test_git_merge_step_log.py::test_a_merge_logs_each_call_in_order_and_names_the_path`
  pins that.

So the list always holds the pre-existing `> head_sha …` and `> merge …` lines beside the new
one. The assertion on line 140 (`DIVERGED_LINE in lines_of(ctx)`) now passes. It failed
before the fix. The other three repro cases pass.

This is a defect in the test (hard rule 1 (c): it asserts a state it can never observe). I may
not edit the file. A possible fix for whoever may: match lines that start with `diverged:`
rather than lines that contain `diverged`, or give the test a name without "diverged" in its
first 30 characters.

### How the fix differs from ANALYSIS.md

The port method is `Git.divergent_branch`, not `Git.diverged`. `GitRecorder` logs every port
call as `> <method> <args>`. With the name `diverged`, that line would break the repro's
ahead, level and behind cases, which allow no line containing "diverged". Hiding the call from
the recorder instead broke `test_a_merge_logs_each_call_in_order_and_names_the_path`, an
existing test with no declared behaviour change. The new name satisfies both. Its behaviour is
exactly the one ANALYSIS.md specifies. `Git.merge` and `catch_up` are unchanged.

### Files changed

- `backend-api/src/orchestrator/domain/ports/git.py`: new port method `divergent_branch`.
- `backend-api/src/orchestrator/infrastructure/git/catch_up.py`: new function
  `divergent_branch(attempt, worktree)`. It runs `symbolic-ref`, `rev-parse --verify` of
  `refs/remotes/origin/{branch}`, and two `merge-base --is-ancestor` checks. It does no fetch
  and moves nothing.
- `backend-api/src/orchestrator/infrastructure/git/subprocess_git.py`: `SubprocessGit.divergent_branch`.
- `backend-api/src/orchestrator/application/steps/git_merge.py`: adds
  `DIVERGED = "diverged: " + LEFT_AS_IS` and the `_divergent_or_none` helper, and writes the
  line after a successful merge. A `GitError` is read as `None`.
- `backend-api/tests/unit/fakes/git.py`: `FakeGit.divergent_branch`, unscripted default `[None]`.
- New `backend-api/tests/unit/test_git_merge_diverged_fake.py`: executor cases on `FakeGit`
  (exactly one line and outcome unchanged for merged, no-upstream and already-merged; `None`
  writes no line; a `GitError` writes no line; a conflict never asks).
- New `backend-api/tests/unit/test_subprocess_git_diverged.py`: the adapter against real git
  (diverged, ahead, level, behind, not held by the origin, detached; `HEAD` never moved).
- New `backend-api/tests/e2e/test_merge_diverged_log.py`: the e2e regression case (attach, a
  `shell` row that commits locally and pushes a different commit from a side clone, then
  `git.merge`; the row is `done` and its attempt log holds the line).

No existing test was changed. The repro files are untouched.

### Commands

- `sh _bmad-output/issues/126/repro.sh`: 1 failed, 3 passed. The failure is the assertion at
  line 141 described above.
- `make lint`: passed (exit 0).
- `make test`: exit 2. 16606 passed, 2 skipped, 1 failed (the same repro assertion). Because
  pytest failed, `make test` stopped before its later steps, so I ran them by hand:
  - `uv run --locked coverage report --include='src/orchestrator/domain/*,src/orchestrator/application/*' --fail-under=100`: 100 %, passed.
  - `pnpm --dir web-client test`: passed.
  - `pnpm --dir dashboard test`: passed.
- New unit files plus `test_git_merge_step_log.py` and `test_git_merge_executor.py`, run with
  pytest: 27 passed.
- `make e2e` / `make e2e-api`: not run. The new e2e case has not been executed.

Blocking condition: repro assertion test_git_merge_diverged_log.py:141 `diverged_lines(ctx) == [DIVERGED_LINE]` can never hold because the test's tmp_path (`test_a_merge_on_a_diverged_bra0`) puts "diverged" into every pre-existing `> head_sha`/`> merge` log line, and the file may not be edited.

## Human Answer

2027-01-02T01:05:58.958967Z · operator

Answer from the lead, acting for the Operator. Your diagnosis is accepted: the reproduction test of this Run, `backend-api/tests/unit/test_git_merge_diverged_log.py`, asserts a state it can never observe (hard rule 1 (c)), because its helper `diverged_lines` keeps every line that contains `diverged` and pytest puts that word into the worktree path. This file was written by this Run and does not exist on main. Option 1 is approved, and only that: change `diverged_lines` so it keeps the lines that start with `diverged:`. Change nothing else in that file: no assertion, no test name, no other helper. Keep the port method name `divergent_branch` as you have it. Say in the pull request text, under its own heading, that this one line of the reproduction test was revised after it was frozen, why, and that the lead approved it. Then finish the step. Do not run `make e2e`: it cannot pass inside a Run on this repository (issue #158); the e2e lanes run in CI on the pull request and the lead reads them before the merge. Record `make e2e` and the new e2e case under "Not verified".
