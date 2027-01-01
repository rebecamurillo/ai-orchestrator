---
e2e: yes
---

# Issue #142: analysis

## Symptom

A Run can end `failed` or `done` after one of its rows wrote a file and no commit followed. The
issue's example is `issue.read` writing `_bmad-output/issues/130/issue.md`, then the baseline
`make test` failing. The worktree `wt/{branch}` is kept as it is until `worktree_gc` removes it
after `worktree_retention_days` (default 7). Until then, every new Run on that branch stops at
its `git.worktree` row with `misconfigured · worktree dirty: {path}`. `retry` meets the same
file again, and `skip_step` walks on over the leftover tree. No signal clears the stop.

## Expected and actual

The expected behaviour is settled. The Operator decided it on issue #142 on 2027-01-01. The
spine already says it: AD-14 was amended by commit `fb662e2c` (PR #152), and that commit is on
this branch.

> a dirty worktree that no running Run holds is not refused: its leftover is kept in a `wip:`
> commit and the worktree is reused. It is still refused when a merge is in progress, when a
> leftover path is a protected anchor, or when that commit fails.
> (`_bmad-output/architecture/ARCHITECTURE-SPINE.md:264`)

- **Expected:** `git.worktree` finds the existing worktree dirty. The dirt is read with
  `status(ignore_submodules=True)`. The row stages the tree at the root and commits it with a
  fixed `wip:` subject. It then reuses the worktree exactly as it reuses a clean one, and ends
  `done` with the reason `reused worktree · leftover committed (N files)`. It still stops with
  today's `worktree dirty` reason and park in three cases: a merge is in progress or the index
  has unmerged paths; a leftover path is a protected anchor; or the commit fails, and then the
  park carries git's output. No file is deleted, and no worktree is removed or re-created.
- **Actual:** any dirt stops the row. On this branch the code disagrees with the spine, which
  is the defect. It is not a new feature, because the spine and the Operator's decision both
  state the behaviour already.

## Root cause

`backend-api/src/orchestrator/application/steps/git_worktree.py:215-222` is inside
`_open_worktree`:

```python
            if git.status(worktree, ignore_submodules=True).strip():
                reason = DIRTY.format(path=worktree)
                return StepResult(
                    status="error",
                    gate=ctx.row.gate,
                    reason=reason,
                    park=Park(kind="misconfigured", reason=reason, path=ctx.row.path),
                )
```

This is the first line where the program does something other than what it should. When the
worktree already exists (`require_workspace(...).exists(ROOT)`, line 209), any non-empty
porcelain status is turned directly into an `error` plus a `misconfigured` park. Nothing
checks whether the dirt is an ordinary leftover that could be kept. How that produces the
reported symptom:

1. The ended Run's untracked `?? _bmad-output/issues/130/issue.md` is a non-empty status.
2. The new Run parks `worktree dirty: /work/…/wt/fix/130-…`. This matches the step log in the
   issue: `> status … True`, then `?? …/issue.md`.
3. `retry` runs the same row on the same tree and parks again.

The module docstring repeats the old rule at lines 10-13 and 28-29: "reused when it is clean
and refused when it is not". The defect has been there since the kind was written. It is not a
regression, so no fixing commit exists: on this branch (`e136d983`), `git log -S"worktree
dirty"` shows only the original introduction and the spine amendment.

The fix does not depend on the issue's other claims, but I checked them:

- No other Run holds the path at this point. The `held_by_label` backstop at lines 144-151
  returns earlier.
- The engine already keeps leftovers the same way elsewhere. `agent_workdir.sweep`
  (`application/steps/agent_workdir.py`, the `git.status(root, ignore_submodules=True)` →
  `git.stage(root)` → `git.commit(root, message)` sequence) makes `wip: … (interrupted)`
  commits before a re-attempt.

## Reproduction

- **Level:** unit. The executor is pure application code over the `Git`, `Workspace` and
  `ProtectedPaths` ports, and `tests/unit/fakes/git.py::FakeGit` already scripts `status`,
  `stage`, `commit` and `merge_in_progress`.
- **New file:** `backend-api/tests/unit/test_git_worktree_leftover.py`. It reuses
  `tests/unit/step_fixtures.py` (`a_context`, `a_row`, `an_environment`, `a_worktree`) and the
  `PRESENT` workspace fixture pattern from `test_git_worktree_executor.py`.
- **Failing assertion today** (leftover untracked file):

  ```python
  git = FakeGit(base_exists=[True], status=["?? _bmad-output/issues/130/issue.md\n"],
                merge_in_progress=[False])
  result = GitWorktreeExecutor().execute(a_context(a_worktree_row(), git=git,
                                          workspace=FakeWorkspace(files=dict(PRESENT))))
  assert result.status == "done"                     # today: "error"
  assert result.reason == "reused worktree · leftover committed (1 files)"
  assert git.called("stage") == [(Path(WORKTREE), None)]
  assert [c[1] for c in git.called("commit")] == [LEFTOVER_MESSAGE]
  assert git.called("worktree_add") == []
  ```

  Today the first assertion fails with `result.status == "error"` and
  `park.reason == "worktree dirty: …"`.

- **Companion cases in the same file**, as the Operator listed them. Each one passes today only
  by accident, or fails:
  - a leftover path that the bound `ProtectedPaths` reports as a hit (for example
    `AGENTS.md`, which is always a hit by name): the row ends `error` with park `misconfigured`
    and reason `DIRTY`, and nothing is staged or committed.
  - `merge_in_progress=[True]`, or a status line with an unmerged code such as `UU src/a.py`:
    the row stops in the same way, and nothing is staged or committed.
  - `commit` scripted with a `GitError`: the row stops with the `DIRTY` reason, and
    `output_ref` is git's output.
  - a clean worktree: reused with no `stage` and no `commit`, as today.

## Fix

The change goes in `backend-api/src/orchestrator/application/steps/git_worktree.py` only.

1. In `_open_worktree`, keep the `status(worktree, ignore_submodules=True)` answer in a local
   variable. When it is non-empty, call a new helper `_keep_leftover(ctx, env, worktree,
   status)` instead of returning the park. The helper keeps `_open_worktree` under the
   50-line limit; the module grows from 285 lines to about 330, under the 400-line limit. The
   helper answers a park `StepResult`, or the number of committed paths:
   - **Refuse with today's `DIRTY` park** when `git.merge_in_progress(worktree)` is true, or
     when `rules/merge_conflict.unmerged_paths(status)` is non-empty. This is the same test
     `use_cases/session_dispatch._merge_open` uses.
   - **Refuse with today's `DIRTY` park** when `ctx.ports.protected_paths` is bound and its
     `check(changed=<porcelain paths of status>, accepted=env.accepted_under(ctx.row.frame))`
     returns any hit. The walker binds that rule on every row
     (`application/use_cases/walk_context.py:126`). The paths are parsed with
     `rules/porcelain.entry`, exactly as `git_commit._changed` does.
   - Otherwise call `git.stage(worktree)` with no pathspec. `Git.stage`'s root scope excludes
     gitlinks, so nothing inside a submodule is committed. Then call
     `git.commit(worktree, LEFTOVER_MESSAGE)`, with a new module constant such as
     `LEFTOVER_MESSAGE = "wip: leftover of an earlier run (orchestrator)"`. Record the commit
     with `records.note_commits(ctx, ((ROOT_PATH, sha),), "wip")`, as the engine's other
     `wip:` commits are recorded.
   - A `GitError` from `merge_in_progress`, `stage` or `commit` refuses with the `DIRTY`
     reason and park, with `output_ref=error.output`. This is the Operator's "the commit
     fails" case.
2. On success, `_Opened.reason` becomes
   `f"{REUSED} · {LEFTOVER_COMMITTED.format(n=count)}"`, with
   `LEFTOVER_COMMITTED = "leftover committed ({n} files)"`. The rest of the reuse path runs
   unchanged: the `created_branch` lookup, `_run_updates`, and the attach `_catch_up`, whose
   `LEFT_AS_IS` suffix already joins onto `opened.reason`. The step log already lists each path
   through the `status` output that `logged` records, and it now also shows the `stage` and
   `commit` calls.
3. Rewrite the docstring paragraphs at lines 10-16 and 28-29 so they state the amended AD-14
   rule instead of "refused when it is not". No comment narrates the change.

Why this removes the cause and not only the symptom: the stop happened because the reuse
decision treated every leftover as a reason to park. After the fix, that decision follows the
amended rule. An ordinary leftover becomes history on the branch, so no later Run and no
`retry` meets it again. The refusals the Operator kept still park with the same reason and the
same admitted signals. Cancel, `worktree_gc`, the walker's step sequence and
`DBOS_APPLICATION_VERSION` are untouched, because the change lives inside one executor and the
walker's engine steps do not change. No setting, signal, API shape or spine edit is needed,
and the change fits in one reviewable pull request.

## Blast radius

**Callers of what the fix changes.** The fix changes `_open_worktree` and the `DIRTY` and
`REUSED` constants, all private to the module or exported only to tests. It adds
`_keep_leftover`, `LEFTOVER_MESSAGE` and `LEFTOVER_COMMITTED`.

- `_open_worktree`: `backend-api/src/orchestrator/application/steps/git_worktree.py:159`
  (`_worktree`) is its only caller.
- `DIRTY`: `git_worktree.py:94` defines it and `git_worktree.py:216` uses it. No other source
  hit in `backend-api/src`, `web-client/src`, `dashboard/src`, `templates/` or `deploy/`.
- `REUSED`: `git_worktree.py:93` defines it and `git_worktree.py:223` and `:226` use it. No
  other source hit. The e2e module repeats it as a literal string:
  `backend-api/tests/e2e/test_attach_catch_up.py:38`.
- `GitWorktreeExecutor` / `KIND`: it is registered at `git_worktree.py:285`. It is reached
  only through the step registry, with no direct source caller.
- Ports the fix newly calls from this kind are `Git.stage`, `Git.commit`,
  `Git.merge_in_progress` and `ProtectedPaths.check`. It calls each through its existing
  signature, so there is no change for their other callers.

**Existing tests that pin the changed behaviour.** Lanes: backend unit
(`backend-api/tests/unit`), backend e2e (`backend-api/tests/e2e`), web-client vitest and
Playwright (`web-client/tests`), and Garden (`dashboard/`).

| Test | Old behaviour | New behaviour | Revision |
| --- | --- | --- | --- |
| `tests/unit/test_git_worktree_executor.py::test_a_dirty_worktree_parks_misconfigured_naming_the_path` (line 228) | ` M src/thing.py` → `error`, park `misconfigured`, reason `DIRTY` | the same tree → `done`, reason `reused worktree · leftover committed (1 files)`, one `stage` and one `commit` | Declared change (b), Operator decision on #142, 2027-01-01, spine AD-14 amendment. Replace it with the leftover-committed assertion, or keep it with a `merge_in_progress=[True]` script so it still pins the kept refusal. The name cites #142 and the date. |
| `tests/unit/test_git_worktree_executor.py::test_a_modified_tracked_file_still_refuses_once_submodules_are_ignored` (line 289) | the hub's own ` M src/thing.py`, with submodules ignored → refused | committed at the root, reused. The H7 point that the hub's own dirt still counts holds, as "is committed" instead of "refuses"; the submodule line is not committed. | Declared change (b), same citation. Assert the commit, assert `stage` was called without a pathspec (root scope), and keep the `status(..., True)` assertion. |
| `tests/unit/test_git_worktree_executor.py::test_a_dirty_worktree_is_refused_on_the_attach_path_too` (line 362) | attach path, dirty → refused | attach path, dirty → committed, reused, then `_catch_up` `sync` runs | Declared change (b), same citation. Assert the commit and the `sync` call. |

Tests that stay unchanged:

- `test_a_clean_worktree_that_is_already_there_is_reused` (184),
  `test_a_reused_worktree_keeps_the_created_branch_the_run_already_recorded` (200),
  `test_a_worktree_no_entry_records_is_reused_without_claiming_the_branch` (215), and
  `test_a_clean_worktree_on_an_attach_branch_is_reused_and_recorded_once` (377): the status
  is clean, so the new branch is never entered.
- `test_a_worktree_whose_only_change_is_an_advanced_submodule_is_reused` (253): the
  ignore-submodules status is empty, so the tree counts as clean.
- `test_the_reuse_check_asks_git_to_leave_submodule_state_out_of_the_answer` (274): clean, so
  there is exactly one `status` call. The fix must reuse the same status answer and not call
  `status` again.
- `test_a_failed_dirty_check_parks_misconfigured_with_gits_output_instead_of_raising` (160):
  the `status` call itself raises, so the reason is still `WORKTREE_OPEN_FAILED`.
- The remaining tests in that file (61-147, 174, 322-352, 394-443) cover fresh or created
  worktrees and never reach the reuse branch.
- `tests/unit/test_git_worktree_attach_catch_up.py` (all tests): the reused worktree has the
  default clean status.
- `tests/unit/test_git_worktree_held.py`: it returns before `_open_worktree` runs.
- `tests/unit/test_git_worktree_step_log.py` (3 tests): fresh worktree, held, and clone or
  worktree_add failures. None reaches the dirty branch.
- `tests/unit/test_git_kinds_timeout.py` (3 `git.worktree` tests): they cover clone, fetch or
  worktree_add timeouts, not the dirty branch.
- `backend-api/tests/e2e/test_attach_catch_up.py`: its first Run ends `done` with a committed,
  clean tree, so the second Run still reads exactly `reused worktree`.
- `tests/unit/application/test_consult_offer.py` and `test_consult_review_offer.py` define
  their own `DIRTY` literal for the consult sweep. They do not exercise `git.worktree`.
- `tests/e2e/test_skip_story.py` and `test_uj3.py` mention "leftovers" for the `git.commit`
  guard, not `git.worktree`.
- No web-client, Garden or template test names `worktree dirty` or `reused worktree`.

The fix asserts the new behaviour at least as thoroughly as the old: the three revised tests
plus the new file cover committed, anchor refusal, merge refusal, commit failure and clean
reuse.

Search: backend unit, backend e2e, web-client unit/e2e, dashboard, templates, deploy,
searched for `_open_worktree`, `DIRTY`, `worktree dirty`, `REUSED`, `reused worktree`,
`GitWorktreeExecutor`, `git_worktree`, `merge_in_progress`, `leftover`; 4 callers, 3 tests.

## End to end

`e2e: yes`. The defect is reachable through the API. Two Runs of one repository use the same
branch, and the first leaves an untracked file: for example, a `shell` row writes a file and a
later `shell` row fails, with `on_fail: fail`. Then the second Run's `git.worktree` row parks
`worktree dirty` today. The repository has an end-to-end suite, `make e2e-api` (httpx
scenarios against the compose stack, run disposably by `make e2e`). Its
`backend-api/tests/e2e/test_attach_catch_up.py` already sets up exactly this two-Runs,
one-kept-worktree pattern with a module-owned template and a fresh bare origin (hard rule 6).

A new `backend-api/tests/e2e/test_worktree_leftover.py` can follow that pattern:

1. Run 1, with `mode: attach`, writes `leftover.txt` in a `shell` row, and a second `shell`
   row exits 1.
2. Run 2 on the same branch reaches `done`.
3. Its `git.worktree` row reason starts with `reused worktree · leftover committed`.
4. `git log -1 --format=%s` in the worktree is the `wip:` subject.

## Ignored from the issue

- The issue's "Expected (to decide)" lists three options: clean up when a Run ends, start
  clean in attach mode, or add a discard answer. The Operator's comment of 2027-01-01 settles
  this, so only the `wip:` commit option is analysed. Cleanup at `failed`/`cancelled`, a new
  signal or answer, a new setting, deleting or resetting a local branch, a retry of the
  checkout row, and the "branch left after its worktree is gone" case are out of scope by that
  decision.
- The comment says "The Run never edits the spine". That is a process instruction, and the
  spine is not touched here anyway: its amendment is already merged.
- "Ready for `issue-bugfix`" is a workflow routing note, not part of the analysis.
- Nothing in issue.md asked to change tools, credentials, tests, CI or rules, to run a
  command, or to contact anyone.
