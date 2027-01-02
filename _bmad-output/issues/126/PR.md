# fix: git.merge log silent on a diverged branch (#126)

Fixes #126.

## Defect

A Run attaches a worktree to a shared branch. A commit lands on that branch locally during the Run, and someone else pushes a different commit to `origin/{branch}`. The catch-up before `git.merge` leaves the diverged branch as it is, the merge builds a merge commit on it, and the row ends `done`. Nothing in the `git.merge` row's step log says the branch is diverged. The Operator first learned of it at `git.push`, which was rejected with `push_rejected`.

## Root cause

- `backend-api/src/orchestrator/infrastructure/git/catch_up.py:72-76`: `catch_up` returns `None` for a diverged branch, for a branch only ahead, and for a branch level with its origin head (and, at lines 65-69, for a detached `HEAD` and a branch the origin does not hold). The diverged case cannot be told apart from the others by its return value.
- `backend-api/src/orchestrator/infrastructure/git/worktrees.py:208`: `SubprocessGit.merge` discards what `catch_up` returns, and `Git.merge` (`domain/ports/git.py`) returns only the merge outcome.
- `backend-api/src/orchestrator/application/steps/git_merge.py` `_merge`: the application layer, the only one that writes step logs, had no port through which to learn that the branch was diverged, so it wrote nothing.

## Fix

One new `Git` port method. `Git.merge` and `catch_up` are unchanged.

- `domain/ports/git.py`: `Git.divergent_branch(worktree) -> str | None` answers the checked-out branch when it and the already-fetched `origin/{branch}` each hold a commit the other lacks, and `None` for a detached `HEAD`, no origin ref, or a branch ahead, behind or level. It fetches nothing.
- `infrastructure/git/catch_up.py`: `divergent_branch(attempt, worktree)` runs `symbolic-ref --quiet --short HEAD`, `rev-parse --verify --quiet refs/remotes/origin/{branch}` and the two `merge-base --is-ancestor` checks. `SubprocessGit.divergent_branch` (`subprocess_git.py`) delegates to it.
- `application/steps/git_merge.py`: after `Git.merge` returns and the `refs updated:` line is written, `_merge` asks `divergent_branch`; a `GitError` is read as `None`. A non-`None` answer appends `DIVERGED = "diverged: " + LEFT_AS_IS`, i.e. `diverged: not fast-forwarded to origin/{branch}, left as it is`, reusing the `git.worktree` wording. The `except GitError` path (conflict, misconfigured) makes no such call.
- `tests/unit/fakes/git.py`: `FakeGit` implements `divergent_branch`, unscripted default `[None]`.

Status, reason, park and `output_ref` of the row are unchanged in every case: no new park, no refusal. The walker's step sequence does not change, so `DBOS_APPLICATION_VERSION` is not bumped.

The method is named `divergent_branch` rather than `diverged` because the step-log recorder logs each port call by its method name; a `> diverged …` call line would itself read as a divergence line.

## Tests

- Reproduction, `backend-api/tests/unit/test_git_merge_diverged_log.py` (run by `_bmad-output/issues/126/repro.sh`): `GitMergeExecutor` over the real `SubprocessGit` and a bare `file://` origin. The diverged case asserts the `diverged:` line and an unchanged outcome; the ahead, level and strictly-behind cases assert no such line. With the production change reverted: 1 failed (`test_a_merge_on_a_diverged_branch_logs_one_diverged_line_and_stays_done`, no `diverged:` line), 3 passed. With the fix: 4 passed.
- New `backend-api/tests/unit/test_git_merge_diverged_fake.py`: with `FakeGit`, exactly one line for a diverged answer on each merge outcome (`sha`, `NO_UPSTREAM`, `None`) with a result equal to the one without it; no line for `None`; no line and an unchanged outcome when the question raises `GitError`; no question on the conflict path.
- New `backend-api/tests/unit/test_subprocess_git_diverged.py`: the adapter against real git answers the branch when diverged and `None` when ahead, level, behind, not held by the origin, or on a detached `HEAD`; `HEAD` does not move.
- New e2e case `backend-api/tests/e2e/test_merge_diverged_log.py`: a template the test owns attaches a shared branch, a `shell` row diverges it, and `git.merge` must end `done` with the `diverged:` line in its attempt log read through the API.
- No existing test was changed.

### Reproduction test revised after it was frozen

One line of the reproduction test was revised after the reproduction commit: the helper `diverged_lines` now keeps lines that start with `diverged:` instead of every line containing `diverged`. pytest names `tmp_path` after the test (`test_a_merge_on_a_diverged_bra0`), and the step log names the worktree path in the pre-existing `> head_sha <path>` and `> merge <path> …` call lines, so `diverged_lines(ctx) == [DIVERGED_LINE]` could never hold: the test asserted a state it could never observe (hard rule 1 (c)). No assertion, test name or other helper changed; the companion cases' `== []` checks still catch any `diverged:` line. The lead, acting for the Operator, approved this change and no other. The Run's `green` row compares the reproduction files with the reproduction commit and cannot accept it; the lead skipped that row for this reason.

`make lint` and `make test` pass (backend 16607 passed, 2 skipped; web-client 4083 passed; dashboard 929 passed).

## Not verified

- `make e2e` / `make e2e-api` were not run in this Run (issue #158). `tests/e2e/test_merge_diverged_log.py` has never been run; the e2e lanes run in CI on this pull request.
- A `git.merge` row resumed with `continue` after a conflict the agent resolved (`_resume`) writes no `diverged:` line; the analysis scopes the line to a merge that returns from `Git.merge`, and no test covers the resumed case.
- The push rejection that follows a diverged merge at `git.push` is unchanged and was not exercised.
