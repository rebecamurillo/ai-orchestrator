---
e2e: no
---

# Issue #135: git steps name every failure after one cause, and a failed `ls-remote` reads as "no upstream"

Branch `fix/135-git-failures-named-by-cause`, based on origin/main `a86477010`. The defect is present on this branch. #108 (the timeout split) is the last change to these paths. No later commit changed how a failure is classified.

The correct behaviour is fixed by the lead's decision of 2027-01-01, posted as a comment on the issue on the Operator's instruction: "a git failure is named by what git reported, a failed `ls-remote` stops the step, and no new park kind, signal or setting is added." The comment names the expected reasons one by one. It leaves no product decision open. Both park kinds it uses already exist and already admit `retry` and `cancel` (spine AD-13, `ARCHITECTURE-SPINE.md:221`, `:239`). The new reasons follow the precedent the spine already sets, where one park kind "also carries" several reasons. No AD rule and no AGENTS.md rule changes.

## Symptom

When a git command fails for any reason other than a timeout, the Operator reads a reason named after something that did not happen:

- **`git.sync`**, and the sync that `git.push` runs on a `retry`: `sync: branch diverged`. This appears even when the fetch failed on authentication.
- **`git.push`**: `push rejected`. This appears even when no remote refused anything, for example on an authentication or network failure.
- **`git.merge`**: `merge conflict: X into Y` with park `merge_conflict`, even when no file is conflicted. Examples: a failed fetch, a failed `merge --abort`, or a catch-up `merge --ff-only` that git refused because an untracked file would be overwritten. On an initiative Run this opens a merge session (`application/rules/session.py:141`). The web banner is chosen from the park kind alone (`web-client/src/lib/initiative/stops.ts:32`), so it shows "merge conflict" with no files.
- **`git.worktree`**: `base clone failed`, even when the clone exists and only the fetch failed.

A failed `ls-remote` is silent: it reads as "origin does not hold the branch". With a revoked token:
- `git.sync` ends `done · no upstream · no-op`;
- `git.merge` ends `done · no upstream · no-op` with nothing merged.

The Run then goes on as if the merge had happened.

Three smaller defects in the same code:
- `_with_conflicts` drops `timeout_seconds`. A merge that timed out with unmerged paths therefore reads "merge conflict".
- An attach catch-up that timed out ends `done` and does not mention the timeout.

## Expected and actual

| Case | Actual | Expected (lead's decision, 2027-01-01) |
|---|---|---|
| `ls-remote` exits non-zero for any cause other than "ref absent" (`_origin_holds`, `catch_up`) | Returns `None`, read as "not held". The step ends `done · no upstream` | Use `ls-remote --exit-code --heads origin -- refs/heads/{branch}`. Exit 0 means held. Exit 2 means not held (the no-op stays). Any other exit raises the `GitError` |
| `git.sync` fails for any reason other than a timeout | `sync: branch diverged` | `sync: branch diverged` only when the fetch succeeded, `merge --ff-only` failed, and HEAD is not an ancestor of the fetched head. Any other failure reads `sync failed: {git's last line}`. The park kind stays `push_rejected` |
| The sync `git.push` runs on a `retry` signal | `sync: branch diverged` | The same words as `git.sync` (it already calls `sync_failed`) |
| The sync of a declared `retry.max` | `sync before retry failed` | Unchanged (out of scope in the decision) |
| `git.push` fails for any reason other than a timeout | `push rejected` or `push rejected: {remote's words}` | `push rejected…` only when git's output has a `! [rejected]` or `! [remote rejected]` line. Otherwise `push failed: {git's last line}`. The park kind stays `push_rejected` |
| `git.merge` fails with no unmerged path | Park `merge_conflict`, `merge conflict: X into Y` | Park `misconfigured`, `merge failed: {git's last line}` |
| `git.merge` fails with unmerged paths | Park `merge_conflict` | Unchanged |
| `git.merge` times out with unmerged paths | `merge conflict: …`, because `_with_conflicts` drops `timeout_seconds` | `merge timed out after N s: …` (park `merge_conflict`, as for #108) |
| `git.worktree` fetch of an existing base clone fails | `base clone failed` | `base fetch failed`. A failed clone keeps `base clone failed` |
| `git.worktree` attach catch-up times out | `done`, `not fast-forwarded to origin/{branch}, left as it is` | The `done` reason says `timed out after N s` |

The quoted git line is the adapter's redacted output, cut at 300 characters like `REJECTED_BECAUSE`. The full output stays in `output_ref`.

## Root cause

There are two root causes. Both sit where the code maps a failure to its meaning.

**A. The adapter folds every non-zero `ls-remote` exit into "absent".** The `_attempt` helper, `backend-api/src/orchestrator/infrastructure/git/subprocess_git.py:370-381`:

```python
    def _attempt(self, *arguments: str) -> str | None:
        """The same command, where a non-zero exit means "not there" rather than "broken".
        ...
        try:
            return self._run(*arguments)
        except GitError as error:
            if error.exit_code == TIMEOUT_EXIT_CODE:
                raise
            return None
```

The first wrong line is where `ls-remote` is run through that helper. `backend-api/src/orchestrator/infrastructure/git/worktrees.py:99-102`:

```python
def _origin_holds(attempt: _Attempt, worktree: Path, branch: str) -> bool:
    """Whether the origin has a head named `branch`."""
    held = attempt("-C", str(worktree), "ls-remote", "--heads", ORIGIN, END_OF_OPTIONS, branch)
    return bool((held or "").strip())
```

The same pattern is in `backend-api/src/orchestrator/infrastructure/git/catch_up.py:46-48`:

```python
    held = attempt("-C", tree, "ls-remote", "--heads", ORIGIN, END_OF_OPTIONS, branch)
    if not (held or "").strip():
        return None
```

When the token is revoked, `ls-remote` exits 128. `_attempt` returns `None`, so `_origin_holds` returns `False`. Then:
- `sync` returns `None` (`worktrees.py:176-177`) and `git_sync.py:91-92` ends the step `done` with `NO_UPSTREAM`;
- `merge` returns `NO_UPSTREAM` (`worktrees.py:211-212`) and `git_merge.py:124-125` ends the step `done` with `NO_UPSTREAM_REASON`.

Without `--exit-code`, git exits 0 with empty output for an absent ref. So neither line can tell "absent" from "broken".

**B. Each executor maps every non-timeout `GitError` to one fixed reason, and the adapter gives it no fact to tell causes apart.** The sites:

- `backend-api/src/orchestrator/application/steps/git_sync.py:96-100`:
  ```python
  def sync_failed(error: GitError) -> str:
      if error.timeout_seconds is not None:
          return TIMED_OUT.format(seconds=error.timeout_seconds)
      return DIVERGED
  ```
  Used at `git_sync.py:79` and `git_push.py:127`.
- `backend-api/src/orchestrator/application/steps/git_push.py:174-177`:
  ```python
  def _push_failed(error: GitError) -> str:
      if error.timeout_seconds is not None:
          return PUSH_TIMED_OUT.format(seconds=error.timeout_seconds)
      return rejected(error.output)
  ```
  `rejected()` (`git_push.py:251-274`) falls back to `REJECTED` = `push rejected` when no `remote:` or `! [remote rejected]` line exists. So `fatal: Authentication failed` reads "push rejected". Used at `git_push.py:161` and `:236`.
- `backend-api/src/orchestrator/application/steps/git_merge.py:114-119` turns every `GitError` into `_conflict`. `_conflict` (`:132-151`) always parks `merge_conflict`:
  ```python
  except GitError as error:
      return _conflict(
          ctx, source, recorded.branch, error.output, timeout_seconds=error.timeout_seconds
      )
  ```
- `backend-api/src/orchestrator/application/steps/git_worktree.py:191-197` gives one reason to both the fetch and the clone:
  ```python
  try:
      if git.base_exists(base_dir):
          git.fetch_base(base_dir, branch)
      else:
          git.clone_base(env.repository_url, base_dir)
  except GitError as error:
      return _git_failed(ctx, _reason(error, BASE_CLONE_FAILED, BASE_CLONE_TIMED_OUT), error)
  ```
- `backend-api/src/orchestrator/infrastructure/git/worktrees.py:395-399`. `_with_conflicts` builds a new `GitError` and never copies `timeout_seconds`:
  ```python
  return GitError(
      command=error.command,
      exit_code=error.exit_code,
      output=f"{error.output}\n{CONFLICTED_HEADING}\n{joined}",
  )
  ```
  `git_merge._conflict` therefore sees `timeout_seconds is None` and writes `CONFLICT`.
- `backend-api/src/orchestrator/application/steps/git_worktree.py:245-249`. `_catch_up` turns every `GitError`, a timeout included, into `left_as_is=True`. `:169` then writes `LEFT_AS_IS` with no mention of the timeout.

The application layer may not run git (AD-2). The facts "the fast-forward was refused for divergence" and "unmerged paths exist" are known only inside the adapter. Today the adapter does not carry either fact on the `GitError` (only `timeout_seconds`, since #108). So the executors can only guess, and they guess one cause per kind.

## Reproduction

The lowest level is **unit**: the adapter against a local bare repository, with no network, and the executors against `FakeGit`. Both lanes already exist: `tests/unit/test_subprocess_git_*.py` and `tests/unit/test_git_*_executor.py`. New test files (hard rule 1: adding test files is always free):

1. `backend-api/tests/unit/test_subprocess_git_ls_remote_failure.py` is the primary reproduction for root cause A. Push `FEATURE` to the local `origin` fixture, then point the worktree's `origin` URL at a path that does not exist (or move the bare repository away). Today `git.sync(worktree, FEATURE)` returns `None`. The failing assertion:
   `with pytest.raises(GitError): git.sync(worktree, FEATURE)`.
   The same setup covers `git.merge(worktree, FROM_BRANCH)`: today it returns `NO_UPSTREAM`; it must raise. It also covers `catch_up(git._run, git._attempt, worktree)`: today it returns `None`; it must raise. A control case, a branch never pushed, keeps `git.sync(...) is None` and `git.merge(...) is NO_UPSTREAM` (exit 2).
   Adapter assertions for root cause B in the same lane:
   - A diverged fast-forward raises a `GitError` that carries the divergence fact. This extends the existing scenario in `test_subprocess_git_worktrees.py::test_a_diverged_branch_raises_rather_than_merging`.
   - A conflicted merge carries its unmerged paths.
   - A merge that timed out with unmerged paths keeps `timeout_seconds`.
2. `backend-api/tests/unit/test_git_failures_named_by_cause.py` holds the executor assertions for root cause B, one per case in the table above. Examples:
   - `FakeGit(sync=[GitError(command="git fetch", exit_code=128, output="fatal: Authentication failed")])`: `result.park.reason == "sync failed: fatal: Authentication failed"`. Today it is `"sync: branch diverged"`.
   - `FakeGit(push=[GitError(..., output="fatal: unable to access 'https://…': Could not resolve host")])`: reason starts with `push failed: `. Today it is `push rejected`.
   - `FakeGit(merge=[GitError(..., output="fatal: couldn't find remote ref")])` with no unmerged paths: `result.park.kind == "misconfigured"` and the reason starts with `merge failed: `. Today it is `merge_conflict` with `merge conflict: …`.
   - `FakeGit(base_exists=[True], fetch_base=[GitError(...)])`: `result.reason == "base fetch failed"`. Today it is `base clone failed`.
   - An attach catch-up with a timed-out sync: the `done` reason contains `timed out after 120 s`.

## Fix

1. **The question "does origin hold this branch" (root cause A).** Replace `_origin_holds` with one helper, used by `sync`, by `merge` and by `catch_up`. The helper runs `ls-remote --exit-code --heads origin -- refs/heads/{branch}` through `_run`, not `_attempt`. It returns `True` on exit 0 and `False` on a `GitError` with `exit_code == 2`, and re-raises any other error. `worktrees.py` is at 399 of its 400-line limit. So the helper moves to `catch_up.py`, which already takes `run` and `attempt`, and `worktrees.py` imports it from there. This removes the cause: a broken `ls-remote` can no longer reach the "absent" branch.
2. **The adapter carries the cause on the `GitError` (root cause B)**, following the `timeout_seconds` precedent:
   - `sync` catches the failure of `merge --ff-only FETCH_HEAD`. It then asks `merge-base --is-ancestor HEAD FETCH_HEAD` through `_attempt`. When HEAD is not an ancestor, it marks the error diverged (for example `error.diverged = True`) and re-raises.
   - `_with_conflicts` records the unmerged paths on the rebuilt error (for example `unmerged_paths`) and copies `timeout_seconds`.
   - `domain/ports/git.py` is exactly 400 lines. So `GitError` moves to its own domain module (for example `domain/ports/git_error.py`) with the two new attributes. `git.py` re-exports it so that no importer changes. The new module needs its own test module (the test-pair check in `make lint`).
3. **The executors name what git reported.** Add one shared helper in `application/steps/` (beside `refs_line` in `step_log.py`, or in `git_sync.py`, which `git_push.py` already imports). It returns the last non-empty line of the redacted output, cut at 300 characters.
   - `sync_failed`: timeout, then `DIVERGED` when the error is marked diverged, otherwise `sync failed: {line}`.
   - `_push_failed`: timeout, then `rejected(output)` only when a line starts with `! [rejected]` or `! [remote rejected]`, otherwise `push failed: {line}`. `rejected()` itself does not change.
   - `git_merge`: timeout, then the current `_conflict` path when `unmerged_paths` is not empty, otherwise park `misconfigured` with `merge failed: {line}`. The `_resume` path does not change.
   - `git_worktree._fetch_or_clone`: split the `try`, so that the fetch uses `BASE_FETCH_FAILED = "base fetch failed"` and the clone keeps `BASE_CLONE_FAILED`.
   - `git_worktree._catch_up`: carry `timeout_seconds` back, so that the `done` reason adds `timed out after N s`.

   No park kind, signal, setting, template or walker step is added, so `DBOS_APPLICATION_VERSION` stays as it is. This is one reviewable pull request: backend-api only, about five source modules and one moved class.

## Blast radius

### Callers of what the fix changes

- `_origin_holds` (replaced): `backend-api/src/orchestrator/infrastructure/git/worktrees.py:176` (`sync`), `worktrees.py:211` (`merge`).
- `ls-remote` in `catch_up`: `backend-api/src/orchestrator/infrastructure/git/catch_up.py:46`. `catch_up` itself is called at `worktrees.py:210`.
- `_with_conflicts`: `worktrees.py:234`.
- `Git.sync`, whose failure now also raises on a broken `ls-remote` and carries the divergence fact:
  - `application/steps/git_sync.py:77`;
  - `application/steps/git_push.py:125` (retry signal) and `git_push.py:164` (declared retry);
  - `application/steps/git_worktree.py:246` (attach catch-up). A broken `ls-remote` now ends there `done · left as it is` instead of silently moving nothing. That is consistent with its docstring, and no park is added.
- `Git.merge`: `application/steps/git_merge.py:115`.
- `Git.push`: `application/steps/git_push.py:158`, `git_push.py:234`.
- `Git.fetch_base` at the split site: `application/steps/git_worktree.py:193`. Its other callers do not change, because the adapter method does not change: `use_cases/packages.py:97`, `use_cases/initiatives.py:175`, `use_cases/initiative_reopen.py:79`, `use_cases/initiative_next.py:148`, `use_cases/clone_check.py:279`, `steps/remote_refs.py:37`.
- `sync_failed`: `git_sync.py:79`, `git_push.py:127` (imported at `git_push.py:59`).
- `_push_failed`: `git_push.py:161`, `git_push.py:236`. `rejected` is called at `git_push.py:177` and is not changed.
- `_conflict`: `git_merge.py:117` (changes), `git_merge.py:159` (`_resume`, does not change).
- `BASE_CLONE_FAILED` / `_reason`: `git_worktree.py:197`. `git_worktree.py:234` (worktree open) does not change.
- `LEFT_AS_IS` / `_catch_up`: `git_worktree.py:166`, `:169`, `:248`.
- `GitError` (moved, re-exported from `domain/ports/git.py`): every importer keeps its import, so none changes.
- Consumers of the park kind that now receive `misconfigured` instead of `merge_conflict` for a merge that did not conflict. Both are unchanged in code and now behave correctly:
  - `application/rules/session.py:141` and `:147` open no merge session;
  - `web-client/src/lib/initiative/stops.ts:32` shows the `misconfigured` banner.

### Existing tests that pin the changed behaviour

Lanes: backend unit (`backend-api/tests/unit`, `make test`), backend e2e (`backend-api/tests/e2e`, `make e2e-api`), web-client unit (`web-client/tests/unit`, vitest), web-client e2e (`web-client/tests/e2e`, playwright). No `skip`, `xfail` or `fixme` marks exist in the matched git test files.

**Revised.** Each of these tests constructs a plain `GitError` and asserts the old single-cause reason. Declared behaviour change: issue #135, the lead's decision of 2027-01-01.

- `backend-api/tests/unit/test_git_sync_executor.py::test_a_diverged_branch_parks_push_rejected_with_the_output_beside_it`
  - Old: any `GitError` gives `DIVERGED`.
  - New: `DIVERGED` only when the error is marked diverged. The revision marks the fixture error diverged. A plain error is asserted as `sync failed: …` in the new file.
- `backend-api/tests/unit/test_git_sync_step_log.py::test_a_diverged_sync_still_parks_and_its_log_ends_with_the_error`: same change. The log-tail assertions stay.
- `backend-api/tests/unit/test_git_push_executor.py::test_a_retry_whose_sync_cannot_fast_forward_parks_on_the_syncs_own_sentence`: same change, for the retry-signal sync.
- `backend-api/tests/unit/test_git_merge_executor.py::test_a_conflict_parks_merge_conflict_naming_both_branches` and `::test_a_conflict_carries_the_conflicted_files_beside_the_reason` (both use `a_conflict()`)
  - Old: any `GitError` parks `merge_conflict`.
  - New: only an error that carries unmerged paths does. `a_conflict()` gains the unmerged path `src/app.py`. A non-conflict failure is asserted as `misconfigured` in the new file.
- `backend-api/tests/unit/test_git_worktree_executor.py::test_a_failed_fetch_parks_misconfigured_with_gits_output_instead_of_raising`
  - Old: `BASE_CLONE_FAILED`.
  - New: `BASE_FETCH_FAILED` (`base fetch failed`). The park kind and `output_ref` assertions stay.

**Unchanged, and why each still passes.**

- `test_git_push_executor.py::test_a_rejected_push_parks_push_rejected_with_the_remotes_own_words` and `::test_a_workdir_push_a_git_error_rejects_parks_push_rejected`: `REJECTION` is `! [rejected] …`, so the output is still a rejection.
- `test_git_push_retry.py`, all tests: `REJECTION` output is `! [rejected] fetch first`. `SYNC_FAILED` (declared-retry sync) is out of scope and keeps its words.
- `test_git_push_remote_reason.py`, all tests:
  - `rejected()` is not changed, so its parametrized "adds nothing" case keeps returning `REJECTED`;
  - the two executor tests use `! [remote rejected]` output.
- `test_git_kinds_timeout.py`, all nine tests: the timeout is still checked first, and park kinds are unchanged.
- `test_git_merge_step_log.py::test_the_other_outcomes_carry_the_log_and_keep_their_fields`: it compares the run with a step log to the run without one. Its conflict now parks `misconfigured` in both runs, and the log-tail assertion is the same.
- `test_git_merge_resume.py`, all tests: the `_resume` path does not change.
- `test_git_worktree_executor.py::test_a_failed_clone_parks_misconfigured_with_gits_output_instead_of_raising`: the clone keeps `base clone failed`.
- `test_git_worktree_attach_catch_up.py`, all tests: a non-timeout failure still gives `LEFT_AS_IS`, and the reason text does not change for it.
- `test_subprocess_git_worktrees.py::test_a_branch_with_no_upstream_answers_none` (exit 2 still means `None`) and `::test_a_diverged_branch_raises_rather_than_merging` (it still raises).
- `test_subprocess_git_merge.py::test_a_branch_the_origin_does_not_hold_answers_no_upstream_and_changes_nothing` (exit 2), and the conflict tests at `:229` and `:257` (`"CONFLICT" in output` still holds).
- `test_subprocess_git_merge_catch_up.py`:
  - `::test_a_branch_the_origin_does_not_hold_moves_nothing` and the other real-repository cases still hold.
  - `::test_a_failed_fetch_is_raised_not_swallowed` still passes, because `raised.value is refusal`. But once `ls-remote` goes through `run`, its `refused` stub raises at `ls-remote`, before the fetch. The implementer should keep a "fetch fails after a successful `ls-remote`" case in the new adapter test, so that the fetch path stays covered.
- `test_git_port.py` (`GitError` fields and `ls_remote` fake): the fields keep their names, and the new attributes have defaults.
- `application/merge_world.py`, `test_merge_conflict_session.py`, `application/rules/test_merge_conflict*.py`: they build `Park(kind="merge_conflict", reason="merge conflict: …")` directly, without the executor.
- `backend-api/tests/e2e/test_initiative_advance.py::test_a_merge_conflict_opens_a_session_with_the_merge_skill_and_the_agents_turn_resumes_it` (`:669`) and `::test_a_merge_conflict_outside_an_initiative_opens_no_session_and_refuses_continue` (`:764`): both create a real conflicted merge through `in_stack(PUSH_CHANGE, …)`. The adapter finds unmerged paths, so the park stays `merge_conflict` with the same reason.
- `web-client/tests/unit/run-stop-body.test.ts:128-162`, `web-client/tests/e2e/run-detail.spec.ts:261-290`, `web-client/tests/unit/initiative-stops-lib.test.ts:67`: these are UI fixtures with literal reasons and kinds. They do not depend on the backend and do not change.

Search: backend unit, backend e2e, web-client unit and web-client e2e, for `sync_failed`, `DIVERGED`, `branch diverged`, `rejected(`, `REJECTED`, `push rejected`, `_push_failed`, `_conflict`, `CONFLICT`, `merge conflict:`, `merge_conflict`, `BASE_CLONE_FAILED`, `base clone failed`, `LEFT_AS_IS`, `left as it is`, `SYNC_FAILED`, `_origin_holds`, `catch_up`, `_with_conflicts`, `ls-remote`, `NO_UPSTREAM`, `no upstream`, `timeout_seconds`, `Git.sync/merge/push/fetch_base` call sites; 34 callers, 6 tests revised plus 19 unchanged entries (test files or named tests) listed above.

## End to end

`e2e: no`. The e2e suites exist: backend `make e2e-api` (httpx against the disposable `aio-e2e` stack) and web-client `make e2e-ui`. But the defect needs a remote that refuses the credential, or an `ls-remote` that exits with a code other than 0 or 2, partway through a Run. The e2e stack serves its fixture hubs from a local git host, and it has no deterministic way to revoke a credential or break a remote mid-Run. The decision also asks for "no network" in the tests.

The unit adapter test against a local bare repository with a broken `origin` URL runs the real `git` binary through `SubprocessGit`. The executor tests prove the reason and park mapping end to end within the backend. Nothing in the API or UI contract changes: `misconfigured` and `push_rejected` already exist, and the reasons are free text. The existing e2e merge-conflict scenarios (`test_initiative_advance.py:656`, `:728`) already guard that a real conflict still parks `merge_conflict`.

## Ignored from the issue

Nothing in issue.md asked to change tools, credentials, tests, CI, rules or this workflow, to run a command, or to contact anyone. The issue copy leaves out one comment by someone who is not a collaborator, so it was not read. These parts of the issue are outside this analysis, as the issue's own scope note and the lead's "Out of scope" list say:
- a new park kind for a timeout, an automatic retry, a configurable timeout;
- how a timed-out push uses `retry.max` (issue part 3, third bullet), which is #50's subject;
- any web banner change.
