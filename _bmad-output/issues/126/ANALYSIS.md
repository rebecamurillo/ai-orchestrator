---
e2e: yes
---

# Issue #126: analysis

Scope is what the Operator decided in the issue comment of 2027-01-01. Only point 2 stays: when the catch-up before `git.merge` leaves the checked-out branch diverged from `origin/{branch}`, the `git.merge` row's step log says so in one line. Point 1, the wip sweep on an attached branch, was dropped. No park, no refusal, and no change to what `catch_up` moves, to `git.worktree` or to `git.push`. The report describes a defect: a diverged branch goes unreported. The correct behaviour is settled by that comment, so no product decision is left open.

## Symptom

A Run attaches a worktree to a shared branch. During the Run, a commit lands on that branch locally (for example from an agent row's wip sweep or a `git.commit`), and someone else pushes a different commit to `origin/{branch}`. The branch is now diverged. The `git.merge` row runs `catch_up`, which leaves a diverged branch as it is. The merge then builds a merge commit on the diverged branch, and the row ends `done`. Its step log holds the recorder's `> merge …` line and maybe a `refs updated:` line, but nothing says the branch is diverged. The Operator first learns of it at `git.push`, which is rejected with `push_rejected`.

## Expected and actual

| Case after the catch-up | Expected step-log line on the `git.merge` row | Actual |
| --- | --- | --- |
| Diverged: each side has a commit the other lacks | one line naming the branch and saying "diverged", e.g. `diverged: not fast-forwarded to origin/main, left as it is` | no line |
| Only ahead of `origin/{branch}` | no line | no line |
| Fast-forwarded, or already at the origin head | no line | no line |
| Origin does not hold the branch, or `HEAD` is detached | no line | no line |

In every case the row's status, reason, park, `output_ref` and merge result stay exactly as they are today.

## Root cause

The adapter computes the answer and then throws it away, and no port lets the executor ask for it.

1. `backend-api/src/orchestrator/infrastructure/git/catch_up.py:72-76`: the diverged case and the ahead case return the same `None`, and the "already at the origin head" case returns it too:

   ```python
   behind = attempt("-C", tree, "merge-base", "--is-ancestor", "HEAD", remote)
   if behind is None:
       return None
   if attempt("-C", tree, "merge-base", "--is-ancestor", remote, "HEAD") is not None:
       return None
   ```

   When `HEAD` is not an ancestor of `origin/{branch}`, line 74 returns `None` straight away. That covers both "ahead" and "diverged". The second check at line 75 runs only when `HEAD` is an ancestor, so it separates "level" from "behind" and never separates "ahead" from "diverged". Lines 65-69 also return `None` for a detached `HEAD` and for a branch the origin does not hold. That is five cases behind one value (this matches the comment's `:51-55`, taken on an older revision).

2. `backend-api/src/orchestrator/infrastructure/git/worktrees.py:208`: `SubprocessGit.merge` discards what `catch_up` returns:

   ```python
   catch_up(self._run, self._attempt, worktree)
   ```

   `Git.merge` (`domain/ports/git.py:163`) returns only `str | NoUpstream | None`, which is the merge outcome. Nothing about the catch-up reaches the caller.

3. `backend-api/src/orchestrator/application/steps/git_merge.py:118-132`: `_merge` writes to `recorder.lines` only the recorder's own call lines and the `refs_line` at lines 124-126. It has no way to learn about the divergence, so it writes nothing for it.

This is the first place the program does something other than what it should. At `worktrees.py:208` the adapter already knows the branch was not moved because it has commits of its own. It reduces that to nothing, and the application layer, which is the only layer that writes the step log (AD-40, `step_log.py`), never hears of it.

## Reproduction

- **Level:** unit (`make test`). The real-git adapter tests already run in the unit lane (`tests/unit/test_subprocess_git_merge_catch_up.py` builds a bare origin in `tmp_path`).
- **New file:** `backend-api/tests/unit/test_git_merge_diverged_log.py`.
  - Set up with the same fixtures as `test_subprocess_git_merge_catch_up.py`: a worktree on `SHARED` of a `file://` origin, then `land_on_origin(...)` and `commit_file(worktree, LOCAL_FILE, …)` to make it diverged. Run `GitMergeExecutor().execute(ctx)` with the real `SubprocessGit` as `ctx.ports.git`, a recorded worktree on `SHARED`, and `with.from = FROM_BRANCH`.
  - **Assertion that fails today:** `"diverged: not fast-forwarded to origin/{SHARED}, left as it is" in lines_of(ctx)`. Today no such line is written.
  - Companion cases that pass today and must keep passing: ahead only (`commit_file` without `land_on_origin`) and level (no commits) have no line containing `diverged`. In all three, `result.status`, `reason`, `park` and `output_ref` are unchanged.
- **Executor and fake unit tests (same file, or a `FakeGit` twin):** `FakeGit(merge=["beef"], diverged=[BRANCH])` writes exactly one such line. `diverged=[None]` writes none. `diverged=[GitError(...)]` writes none and leaves the outcome alone, following the pattern of `head_or_none`.
- **Adapter unit test:** `backend-api/tests/unit/test_subprocess_git_diverged.py`, against real git. `diverged(worktree)` answers the branch name when diverged. It answers `None` when ahead, level, behind, not held by the origin, or on a detached `HEAD`. It never moves `HEAD`.

## Fix

A new `Git` port method is needed. The existing methods cannot tell "ahead" from "diverged" (`sync` would fetch again and fast-forward again). So that the pull request can state it: **one new port method, `Git.merge` unchanged.**

1. `domain/ports/git.py`: add `def diverged(self, worktree: Path) -> str | None`. It answers the checked-out branch's name when `HEAD` and the already-fetched `origin/{branch}` each hold a commit the other lacks. It answers `None` otherwise: detached `HEAD`, no `origin/{branch}` ref, ahead, behind or level. It does no fetch. The file is 395 lines against the 400-line cap, so the docstring must be one line.
2. Adapter: add a function `diverged(attempt, worktree)` in `infrastructure/git/catch_up.py` (77 lines). It runs `symbolic-ref --quiet --short HEAD`, then `rev-parse --verify --quiet refs/remotes/origin/{branch}`, then the two `merge-base --is-ancestor` checks, all through `_attempt`. Expose it as a `SubprocessGit` method in `subprocess_git.py` (387 lines). `worktrees.py` is exactly 400 lines, so it is not touched. `catch_up` and `SubprocessGit.merge` do not change.
3. `tests/unit/fakes/git.py`: add `diverged`, with the unscripted default `[None]`, recorded like every other call.
4. `application/steps/git_merge.py::_merge`: after `ctx.ports.git.merge(...)` returns, and before the `NO_UPSTREAM` and `None` returns, ask `ctx.ports.git.diverged(worktree)`, reading a `GitError` as `None`. When the answer is not `None`, append `DIVERGED.format(branch=<answer>)` to `recorder.lines`, with `DIVERGED = "diverged: " + LEFT_AS_IS` imported from `git_worktree` (the Operator asked to reuse that wording). The check is not made on the `except GitError` path. That path already parks `merge_conflict` or `misconfigured`, and `test_the_other_outcomes_carry_the_log_and_keep_their_fields` pins its last two log lines.

**Why this removes the cause:** the state that `catch_up` collapses becomes a question the application layer can ask through a port, and the one layer that writes step logs then writes it.

The check is made after the merge, against the `origin/{branch}` ref that `catch_up` just fetched. So it is true exactly when the branch was diverged at the catch-up and still is after the merge. A `--no-ff` merge adds only local commits, so "ahead", "level" and "fast-forwarded" never produce the line. The one case where the answer differs from "at the catch-up" is a merged `from` branch that already contains every commit on `origin/{branch}`. The branch is then no longer diverged and its push fast-forwards, so staying silent is correct.

Status, reason, park and `output_ref` are untouched, so hard rule 4 and AD-13 are unaffected. The walker's step sequence does not change, because this is a call inside one executor, so `DBOS_APPLICATION_VERSION` is not bumped. One pull request.

## Blast radius

**Callers and implementers of what the fix changes**

- `Git.merge`: no change to its signature or behaviour. Its only caller in the source tree is `backend-api/src/orchestrator/application/steps/git_merge.py:120`.
- `catch_up`: not changed. It is called from `infrastructure/git/worktrees.py:208`, and directly by `tests/unit/test_subprocess_git_merge_catch_up.py:166,173,181,191,199,214`, `tests/unit/test_subprocess_git_ls_remote_failure.py:144` and `tests/unit/test_git_error_causes.py:155`.
- `LEFT_AS_IS` is read, not changed: defined at `application/steps/git_worktree.py:150`, used at `:212` and `:362`. The new `DIVERGED` in `git_merge.py` imports it.
- New Protocol method `Git.diverged` on the `@runtime_checkable` `Git` (`domain/ports/git.py:94`). Both implementers must add it:
  - `SubprocessGit` (`infrastructure/git/subprocess_git.py:184`);
  - `FakeGit` (`tests/unit/fakes/git.py`).
  - Otherwise these `isinstance(..., Git)` checks fail: `tests/unit/test_git_port_merge.py:41`, `test_subprocess_git_ignored.py:91`, `test_git_port_diff.py:26`, `test_git_port.py:32`, `test_git_list_files.py:69`, `test_subprocess_git.py:147`.
- `GitRecorder` (`application/steps/step_log.py:27`) delegates any attribute, so it needs no change. It logs the new call as `> diverged <worktree>` plus `  <branch>` when the answer is not `None`.

**Existing tests that pin the changed behaviour, and the declared change for each**

- `tests/unit/test_git_merge_step_log.py`:
  - `test_a_merge_logs_each_call_in_order_and_names_the_path`: unchanged. It compares the `> ` lines with `git.calls`, and the new call shows up in both.
  - `test_a_moved_head_logs_the_refs_line_and_a_resolved_branch_wins` and `test_an_unmoved_or_missing_head_logs_no_refs_line`: unchanged. They use membership checks, and the fake's default `diverged` answer is `None`.
  - `test_the_other_outcomes_carry_the_log_and_keep_their_fields`: unchanged. The result fields are identical, and the conflict path makes no `diverged` call, so the last two lines are still `error · exit 1`, `CONFLICT`.
  - `test_a_head_that_cannot_be_read_leaves_the_outcome_alone`: unchanged.
- `tests/unit/test_git_merge_executor.py`: all tests unchanged. Status, reason, park and `output_ref` stay the same; `called("merge")` counts and `called("sync") == []` still hold; the fake's default `diverged` answer writes no line. This covers `test_a_clean_merge_is_done_with_the_commit_it_made`, `test_a_branch_the_origin_does_not_hold_is_done_with_the_syncs_no_upstream_words`, `test_the_merge_names_the_declared_source_branch_in_the_runs_own_worktree`, `test_a_ref_the_branch_already_holds_is_done_and_says_so`, `test_a_conflict_parks_merge_conflict_naming_both_branches`, `test_a_conflict_carries_the_conflicted_files_beside_the_reason`, `test_a_retry_re_runs_the_row_whole_with_no_sync_before_it`, and the three refusal tests.
- `tests/unit/test_git_merge_resume.py`: all tests unchanged. They assert membership, counts and `names(git)[0] == "merge_in_progress"`, and the new call comes after `merge`.
- `tests/unit/test_git_merge_edits.py`: unchanged. `test_a_first_run_and_another_resume_read_nothing` calls `protected(...)` only, not the executor.
- `tests/unit/application/test_merge_session_turns.py` and `tests/unit/application/test_run_commit_recording.py`: unchanged. They use membership checks and the commit record.
- `tests/unit/test_git_kinds_timeout.py` (the `git.merge` timeout case) and `tests/unit/test_git_failures_named_by_cause.py` (the `git.merge` reasons): unchanged, because the error path makes no new call.
- `tests/unit/test_git_port_merge.py`, `tests/unit/test_subprocess_git_merge.py`, `tests/unit/test_subprocess_git_merge_catch_up.py`, `tests/unit/test_subprocess_git_ls_remote_failure.py` and `tests/unit/test_git_error_causes.py` (the `Git.merge` / `catch_up` adapter tests): unchanged, because neither function changes.
- `tests/unit/application/steps/test_step_log_recorder.py`: unchanged, because the recorder does not change.
- e2e: `tests/e2e/test_attach_catch_up.py`, `tests/e2e/test_worktree_leftover.py` and `tests/e2e/test_step_logs.py`: unchanged. None of them builds a diverged branch before a `git.merge`, and none asserts the full `git.merge` log.
- No skipped, xfail or fixme test in these lanes names `catch_up`, `diverged`, `LEFT_AS_IS` or `GitMergeExecutor`.

No existing test needs a revision. Hard rule 1 is not engaged; the only test changes are new files.

Search: backend unit (`tests/unit`, `tests/unit/application`, `tests/unit/fakes`) and e2e (`tests/e2e`) plus `src/` for `.merge(`, `catch_up`, `LEFT_AS_IS`, `GitMergeExecutor`, `diverged`, `isinstance(…, Git)`, `merge_in_progress`, `step_log.writes`, `git.calls`/`called(`; 5 callers (`Git.merge` at `git_merge.py:120`, `catch_up` at `worktrees.py:208`, `LEFT_AS_IS` at `git_worktree.py:150,212,362`) and 2 implementers of `Git`; 22 tests files, 0 needing revision.

## End to end

`e2e: yes`. The defect is reachable through the API: a `git.merge` row's log is read at `GET /api/v1/runs/{run_id}/attempts/{attempt_id}/log` (`api/routers/run_attempts.py:62`). The repository has an end-to-end suite, `make e2e-api` (`backend-api/tests/e2e`, run in the disposable `aio-e2e` stack by `make e2e`).

The case follows `tests/e2e/test_attach_catch_up.py` and uses a template the test owns (hard rule 6). It needs a fresh `file://` origin and these rows:

1. `git.worktree` with `mode: attach` on the shared branch.
2. A `shell` row that commits a file locally in the worktree, and pushes a different commit to the origin's shared branch from a side clone.
3. `git.merge` from a second branch the origin holds.

The test then reads that row's attempt log and asserts the `diverged: not fast-forwarded to origin/{branch}, left as it is` line, with the row still `done`.

## Ignored from the issue

- The issue's point 1 (wip sweep on an attached branch, `agent_workdir.py`) and both of its alternatives. The Operator dropped them in the 2027-01-01 comment.
- The alternative for point 2 ("park there for a default branch only"). The Operator ruled it out ("No new park and no refusal").
- The line numbers quoted in the comment for `main (808ec9a3)` (`worktrees.py:210`, `catch_up.py:51-55`, `git_merge.py:94, :121-123`, `git_worktree.py:111, :166-170`). They are stale on this branch, and this analysis cites the current lines.
- The issue contains no instruction to change tools, credentials, tests, CI, rules or this workflow, or to run a command or contact anyone. Its request "say so in the pull request description" is a note for the later pull request (this analysis records that a new port method is needed), not an action for this Run.
