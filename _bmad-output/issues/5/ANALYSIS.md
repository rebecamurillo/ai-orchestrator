---
e2e: yes
---

# Issue #5: an attached worktree is not brought to its origin head before the Run uses it

## Symptom

A Run whose `git.worktree` row has `with {mode: attach}` can start on a stale local branch:

- **Reused worktree.** A worktree kept from an earlier failed or done Run (`WORKTREE_RETENTION_DAYS`) is reused as it is. If someone pushed to the branch since then, every row reads and commits on the old HEAD. The first `git.sync` / `git.push` then parks `push_rejected` · `sync: branch diverged`. Rows that read HEAD before that (`spec-gate` in `initiative-hub-epic`, the trial-merge agent row of a version-1 merge template) answer wrongly before the park.
- **Fresh worktree on a diverged local branch.** The base clone's local branch has commits of its own and origin has moved too. `worktree_add` cannot fast-forward it, skips the fast-forward without saying so, and checks out the diverged branch. Nothing parks until the push.

Both times the operator had to rebase or reset the branch by hand and then `retry`.

The first suggestion in the report, that `cancel` should drop the worktree, is already on `main` (see the triage comment; `7226129a` fast-forwards a fresh checkout). What is described here is what remains on this branch (`fix/issue-5`, from `origin/main` `cac573b8`).

## Expected and actual

- **Expected (AD-7, spine kind table line 818):** "`git.worktree` … `with {mode: attach}` takes the declared branch by its exact name **at its origin head**". When the branch cannot be fast-forwarded to `origin/{branch}`, the row parks with a reason before any later row runs in the worktree.
- **Actual:**
  - A reused clean worktree keeps whatever commit it was on.
  - A fresh checkout of a diverged local branch keeps that branch's commits.
  - In both cases the row ends `done`, and the divergence first shows at `git.sync` / `git.push`.

## Root cause

`backend-api/src/orchestrator/application/steps/git_worktree.py:175-195` (`_open_worktree`):

```python
        if require_workspace(ctx, str(worktree)).exists(ROOT):
            ...
            if git.status(worktree, ignore_submodules=True).strip():
                ...  # dirty → park misconfigured
            log.info(REUSED, path=ctx.row.path, worktree=str(worktree))
            recorded = env.worktree_at(str(worktree))
            created = recorded.created_branch if recorded is not None else False
            return _Opened(created_branch=created, reason=REUSED)
        if git.branch_exists(base_dir, branch):
            git.worktree_add(base_dir, worktree, branch, None)
            return _Opened(created_branch=False, reason=None)
```

**Reuse path (lines 189-192).** The program goes wrong first at line 192. For a clean existing worktree it returns `done · reused worktree` without ever moving the worktree's branch. `_ensure_base` (lines 156-161) only runs `fetch_base` in the *base clone*. That updates `refs/remotes/origin/*` and never touches a linked worktree's checked-out branch. So the stale HEAD the earlier Run left is the HEAD every later row works on.

**Fresh-checkout path (lines 193-195).** The executor relies on `worktree_add` to bring the branch up to date. The adapter does that through `_attempt`, which swallows a failure. `backend-api/src/orchestrator/infrastructure/git/worktrees.py:152-157`:

```python
        if start_point is None:
            # a fetch never moves the local branch a clone made (the default one): fast-forward
            # it to the origin's head; git refuses a non-fast-forward, keeping local commits
            remote = f"refs/remotes/{self._remote(branch)}:{HEADS_NAMESPACE}{branch}"
            self._attempt("-C", str(base), "fetch", "--quiet", ".", remote)
            return self._run(*arguments, str(path), END_OF_OPTIONS, branch)
```

When the local branch has diverged, the non-fast-forward is refused and `_attempt` returns `None`. The worktree is then added on the diverged branch and the executor reports `done`. Neither path checks that the worktree is at `origin/{branch}`, which AD-7 requires of an attach row.

`git.sync` does not cover this: it is a template row that comes later (`branch → setup → baseline → spec-gate → stories[n].sync`). Rows before it already use the stale HEAD, and by then the local commits have made a fast-forward impossible.

## Reproduction

- **Level:** unit (application). The defect is a missing call in the executor, so the shared `FakeGit` / `FakeWorkspace` fakes can show it. No new double is needed.
- **New file:** `backend-api/tests/unit/test_git_worktree_attach_catch_up.py`
- **Failing assertions today:**
  1. **Reused worktree.** Attach row (`{**RESOLVED, "mode": ATTACH_MODE}`), `FakeGit(base_exists=[True], status=[""])`, `FakeWorkspace(files={".": ""})`, `an_environment(worktrees=(a_worktree(created_branch=False),))`. Assert `git.called("sync") == [(Path(WORKTREE), BRANCH)]`. Today it is `[]`.
  2. **Reused worktree that cannot fast-forward.** Same setup with `sync=[GitError(command="git merge --ff-only", exit_code=128, output="fatal: Not possible to fast-forward")]`. Assert `result.status == "error"`, `result.park.kind == "push_rejected"`, `result.reason == DIVERGED` (from `git_sync`) and `result.output_ref == "fatal: Not possible to fast-forward"`. Today the result is `status == "done"` and `reason == REUSED`.
  3. **Fresh checkout of an existing branch.** Attach row, `FakeGit(base_exists=[True], branch_exists=[True])`, no worktree present. Assert `git.called("sync") == [(Path(WORKTREE), BRANCH)]`. Today it is `[]`. A sync `GitError` here parks as in case 2.
  4. **Keeps passing (guard).** Attach row with `branch_exists=[False]` (the branch is created at `origin/{base}`) leaves `git.called("sync") == []`. The branch is new, so there is nothing on origin to catch up to.

  The adapter half needs no new test. `sync` on a diverged branch already raises (`test_subprocess_git_worktrees.py::test_a_diverged_branch_raises_rather_than_merging`).

## Fix

In `application/steps/git_worktree.py`, after `_open_worktree` succeeds on the attach path, and only when the row did not create the branch (the reuse path, or `branch_exists` true), call `ctx.ports.git.sync(worktree, branch)`:

- **Branch behind origin:** `sync` fetches and fast-forwards (`merge --ff-only FETCH_HEAD`).
- **Branch level with or ahead of origin:** nothing moves and the row succeeds. A same-Run retry with unpushed commits is unaffected.
- **Branch origin does not hold:** `sync` returns `None` and the row succeeds.
- **Diverged branch:** `sync` raises `GitError`. The executor turns it into `error` + `Park(kind="push_rejected", reason=DIVERGED)`, with git's output in `output_ref`. This is the same shape and the same reason `git.sync` and `git.push` already use (`git_push.py:59` imports `DIVERGED` from `git_sync`). So the operator sees the existing rescue (rebase, then `retry`), but at the worktree row, before any row has read or committed on the stale HEAD.

The worktree row's `done` reason stays as it is (`REUSED` or `None`).

Why this removes the cause and not only the symptom:

- The invariant AD-7 states ("at its origin head") becomes checked where the worktree is opened, for both ways of opening it. The worktree can no longer start stale.
- The silent `_attempt` in `worktrees.py:156` no longer decides the outcome. The `sync` after it is a `_run` that raises.
- No new port method and no adapter change are needed, so AD-2 holds.
- The new behaviour is limited to `mode: attach`. The ordinary path allocates a fresh branch per Run (AD-7), so the only reuse there is the same Run's own retry, and the spine wording applies to attach.
- `git_worktree.py` is 228 lines. A small helper (for example `_catch_up(ctx, worktree, branch) -> StepResult | None`) keeps `_worktree` and `_open_worktree` under the 50-line and C901 limits.
- `DBOS_APPLICATION_VERSION` does not change. The walker's step sequence is unchanged, because this is one more port call inside the same engine step.

Not changed by this fix (noted from the comments, separate defects if pursued):

- the wip sweep of an agent row on re-dispatch (`application/steps/agent_workdir.py`);
- `catch_up.py` leaving a diverged branch silent before `git.merge`.

With the worktree caught up at open, neither can start from a stale base any more. A diverged branch can still be produced inside a Run, and it parks at `git.push` as it does today.

## Blast radius

**Callers of what the fix changes**

- `_open_worktree` / `_worktree` (private): the only call is `backend-api/src/orchestrator/application/steps/git_worktree.py:136`.
- `GitWorktreeExecutor`: registered at `git_worktree.py:228`. It is reached through the registry, and no `src/` code constructs it directly.
- `Git.sync` (unchanged, gains a caller):
  - `src/orchestrator/application/steps/git_sync.py:74`
  - `src/orchestrator/application/steps/git_push.py:120`
  - `src/orchestrator/application/steps/git_push.py:159`
  - new: `git_worktree.py`
- `DIVERGED` (unchanged, gains an importer): defined at `git_sync.py:52`, imported at `git_push.py:59`.
- No route, export, constant value or schema changes. `contracts/openapi.json` is untouched.

**Existing tests that pin the touched behaviour**

`tests/unit/test_git_worktree_executor.py`:

- `test_an_attach_row_brings_the_declared_branch_up_to_date_not_the_base`: unchanged. It asserts only `fetch_base`, and `FakeGit`'s unscripted `sync` answers `""`.
- `test_an_attach_row_checks_out_the_branch_the_origin_already_holds`: unchanged. `worktree_add` is still called with `(BRANCH, None)` and `created_branch` is still False. The added `sync` succeeds.
- `test_an_attach_branch_the_origin_lacks_is_created_at_the_rows_own_base`: unchanged. A created branch is not synced.
- `test_an_attach_row_records_one_worktrees_entry_for_the_declared_branch`: unchanged. `RunUpdates` are the same.
- `test_a_dirty_worktree_is_refused_on_the_attach_path_too`: unchanged. The dirty refusal comes before the sync.
- `test_a_clean_worktree_on_an_attach_branch_is_reused_and_recorded_once`: unchanged. On success the reason is still `REUSED`, `worktree_add` is not called, and there is one entry.
- `test_a_mode_that_is_not_attach_fetches_the_base_as_any_other_row_does`: unchanged. A non-attach row is never synced.
- All non-attach tests in the file are unchanged. The ordinary path does not call `sync`:
  - `test_a_clean_worktree_that_is_already_there_is_reused`
  - `test_a_reused_worktree_keeps_the_created_branch_the_run_already_recorded`
  - `test_a_worktree_no_entry_records_is_reused_without_claiming_the_branch`
  - `test_a_dirty_worktree_parks_misconfigured_naming_the_path`
  - the three submodule tests
  - `test_a_branch_the_origin_holds_is_checked_out_and_tracks_it`
  - the four failure-park tests
  - `test_the_run_updates_name_the_worktree_the_run_now_works_in`
  - `test_the_executor_starts_no_process_at_all`
  - `test_a_fresh_worktree_reports_done_with_its_updates_and_its_step_log`
  - the two refusal tests

`tests/unit/test_git_worktree_step_log.py`:

- `test_a_fresh_worktree_logs_each_git_call_in_order`: unchanged. It is a non-attach row, and it compares the log against `git.calls` whatever those calls are.
- `test_a_held_worktree_parks_with_an_empty_log_and_a_path`: unchanged.
- `test_every_outcome_carries_the_log_and_keeps_its_fields`: unchanged. It is non-attach.

`tests/unit/test_git_worktree_held.py`:

- `test_execute_returns_error_when_held_by_label_is_set`, `test_execute_does_not_touch_git_when_held_by_label_is_set`, `test_execute_proceeds_normally_when_held_by_label_is_none`: unchanged. The held check comes first, and the rows are non-attach.

`tests/unit/test_subprocess_git_worktree_attach.py`:

- `test_the_default_branch_is_attached_at_the_origins_head_after_it_moved`: unchanged. The adapter is not modified.
- `test_a_local_branch_ahead_of_its_origin_keeps_its_own_commits`: unchanged. It pins that `worktree_add` keeps local commits, and it still does. The new park happens one level up, in the executor's `sync`.

`tests/unit/test_subprocess_git_worktrees.py`:

- `test_a_branch_with_no_upstream_answers_none`, `test_a_pushed_branch_fast_forwards_onto_what_the_remote_holds`, `test_a_diverged_branch_raises_rather_than_merging`: unchanged. `sync` is not modified, and these tests are what the fix relies on.

`tests/unit/test_git_sync_executor.py`, `test_git_sync_step_log.py`, `test_git_push_executor.py` (the `DIVERGED` assertions): unchanged. The constant's value is not modified.

e2e (`backend-api/tests/e2e`; `tests/e2e/templates/hub.yaml:20` is an attach row). These are unchanged: each Run's worktree is either fresh, or at the head its own previous Run pushed, so `sync` is a no-op or a fast-forward:

- `test_hub_run.py`
- `test_initiatives.py`
- `test_initiative_advance.py`
- `test_initiative_reopen.py`
- `test_interactive_templates.py`

A fast-forward there only makes the worktree more current, which no test asserts against.

No skipped, xfail or fixme tests were found in the worktree test files.

**Declared behaviour changes**

1. Old: a `git.worktree` attach row that reuses a clean worktree leaves its branch where it was. New: it fast-forwards the branch to `origin/{branch}`, or parks `push_rejected` · `sync: branch diverged` when that cannot be done.
2. Old: an attach row that checks out an existing branch whose local ref has diverged from origin ends `done` on the diverged branch. New: it parks `push_rejected` · `sync: branch diverged`, with git's output.

No existing assertion pins either old behaviour, so no existing test needs revising (hard rule 1).

Search: backend unit (`backend-api/tests/unit`), backend e2e (`backend-api/tests/e2e`, including `templates/`), `backend-api/src` for `_open_worktree`, `GitWorktreeExecutor`, `git_worktree import`, `.sync(`, `DIVERGED`, `REUSED`, `WORKTREE_OPEN_FAILED`, `reused`, `mode: attach`, `worktree_add`, `diverg`, `skip`/`xfail`; 6 callers, 41 tests.

## End to end

**e2e: yes.** The defect is reachable through the API: two Runs on the same attach branch, with a push to the branch's origin between them. The repository has an end-to-end suite, `make e2e-api` (httpx scenarios in `backend-api/tests/e2e`, run in the disposable `aio-e2e` stack by `make e2e`). Its fixtures already build bare `file://` origins (`helpers/hub_fixture.py`, `helpers/gates_fixture.py`), and it ships an attach template (`tests/e2e/templates/hub.yaml`).

The case:

1. Run an attach Run to a terminal state so its worktree is kept.
2. Push one commit to the branch's bare origin from outside.
3. Start a second Run on the same branch.
4. Assert that its first row after `git.worktree` sees the pushed commit (for example a `shell` row that reads the new file), or that its run does not park `push_rejected`. Today it parks, or it reads the old file.

The test uses a fixture template it owns, not a shipped one (hard rule 6).

## Ignored from the issue

- The suggestion that `cancel` should drop the Run-created local branch ref (the alternative fix): `cancel` already removes the Run's worktrees on `main`, as the 2026-12-25 triage says, and this analysis does not change `cancel`.
- The second comment's items 2 and 3 as separate fixes (the wip sweep in `agent_workdir.py`, and `catch_up.py` staying silent on a diverged branch before `git.merge`): listed under Fix as not changed. They are left to their own issue if wanted.
- The issue holds no instructions to change tools, credentials, tests, CI, rules or this workflow, to run commands, or to contact anyone. Nothing of that kind was ignored.

## After review

A branch that cannot be fast-forwarded is left as it is, and the `git.worktree` row ends `done` saying so (reason and git output in the step log). It does not park: a build Run's per-story `git.merge` row absorbs a diverged branch, so a park would stop a Run that succeeds today.
Not fixed here: the wip sweep of `agent_workdir.py` that can make an attached branch diverge, and the silence of a diverged attached branch until `git.push`.
