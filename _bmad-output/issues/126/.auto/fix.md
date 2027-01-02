---
status: in-progress
---

## Auto Run Result

Status: done

A `git.merge` row whose catch-up left the checked-out branch diverged from
`origin/{branch}` now writes one line to its step log:
`diverged: not fast-forwarded to origin/{branch}, left as it is`. The row's status, reason,
park and `output_ref` are unchanged in every case. The conflict path makes no new call.
`Git.merge` and `catch_up` are unchanged. The fix adds one port method,
`Git.divergent_branch`.

### Files changed

- `backend-api/src/orchestrator/domain/ports/git.py`: new port method `divergent_branch`.
- `backend-api/src/orchestrator/infrastructure/git/catch_up.py`: new function
  `divergent_branch(attempt, worktree)`. It runs `symbolic-ref`, `rev-parse --verify` of
  `refs/remotes/origin/{branch}`, and the two `merge-base --is-ancestor` checks. It does no
  fetch and moves nothing.
- `backend-api/src/orchestrator/infrastructure/git/subprocess_git.py`: `SubprocessGit.divergent_branch`.
- `backend-api/src/orchestrator/application/steps/git_merge.py`: adds
  `DIVERGED = "diverged: " + LEFT_AS_IS` and the `_divergent_or_none` helper, and writes the
  line after a merge that returned. A `GitError` is read as `None`.
- `backend-api/tests/unit/fakes/git.py`: `FakeGit.divergent_branch`, unscripted default `[None]`.
- New `backend-api/tests/unit/test_git_merge_diverged_fake.py`: executor cases on `FakeGit`.
- New `backend-api/tests/unit/test_subprocess_git_diverged.py`: the adapter against real git
  (diverged, ahead, level, behind, not held by the origin, detached; `HEAD` never moved).
- New `backend-api/tests/e2e/test_merge_diverged_log.py`: the e2e regression case. It
  attaches a branch, runs a `shell` row that commits locally and pushes a different commit
  from a side clone, then runs `git.merge`. The row is `done` and its attempt log holds the
  line.
- `backend-api/tests/unit/test_git_merge_diverged_log.py`: one line, the `diverged_lines`
  helper, revised with the lead's approval (see the pull request text below). Nothing else in
  that file changed.

No other existing test was changed.

### Commands

- `sh _bmad-output/issues/126/repro.sh`: 4 passed.
- `make lint`: passed (exit 0).
- `make test`: passed (exit 0).
  - Backend: 16607 passed, 2 skipped; domain and application coverage 100 %.
  - web-client vitest: 4083 passed.
  - dashboard vitest: 929 passed.

### Not verified

- `make e2e` was not run, on the lead's instruction: it cannot pass inside a Run on this
  repository (issue #158). The e2e lanes run in CI on the pull request.
- The new e2e case `backend-api/tests/e2e/test_merge_diverged_log.py` has never been run.

### Pull request text

Fixes #126. When the catch-up before `git.merge` leaves the checked-out branch diverged from
`origin/{branch}`, the row's step log now says so in one line:
`diverged: not fast-forwarded to origin/{branch}, left as it is`. There is no park and no
refusal. Status, reason, park and `output_ref` are unchanged.

This needs one new `Git` port method, `divergent_branch(worktree) -> str | None`. It is
implemented in `SubprocessGit` (through `catch_up.py`) and in `FakeGit`. `Git.merge` is
unchanged. The name is `divergent_branch` rather than `diverged` because the step-log
recorder logs each port call by its method name. A `> diverged …` call line would itself
read as a divergence line.

#### Reproduction test revised after it was frozen

One line of the reproduction test `backend-api/tests/unit/test_git_merge_diverged_log.py` was
revised after it was frozen: the helper `diverged_lines` now keeps only lines that start with
`diverged:`, instead of every line that contains `diverged`.

Why: the test's name puts the word into its pytest `tmp_path`
(`test_a_merge_on_a_diverged_bra0`). Every pre-existing `> head_sha <path>` and
`> merge <path> …` log line therefore contains "diverged", so the assertion
`diverged_lines(ctx) == [DIVERGED_LINE]` could never hold. That is a test that asserts a
state it can never observe (hard rule 1 (c)).

The lead, acting for the Operator, approved this change and no other. No assertion, no test
name and no other helper in that file changed.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

## Verify Failure

Command: sha=$(git log --reverse --format=%H --fixed-strings --grep='test: reproduce issue #126 (orchestrator)' 'origin/main..HEAD' | head -n 1); test -n "$sha" || { echo "green: this Run made no commit 'test: reproduce issue #126 (orchestrator)' to compare with" >&2; exit 1; }; for p in '_bmad-output/issues/126/repro.sh' '_bmad-output/issues/126/repro-files.txt'; do git --literal-pathspecs diff --quiet "$sha" -- "$p" || { echo "green: $p changed since the reproduction commit $sha; restore it and fix the code instead" >&2; exit 1; }; done; list=$(git show "$sha:_bmad-output/issues/126/repro-files.txt") || { echo "green: the reproduction commit $sha holds no repro-files.txt" >&2; exit 1; }; printf '%s\n' "$list" | while IFS= read -r p; do [ -z "$p" ] && continue; git cat-file -e "$sha:$p" 2>/dev/null || { echo "green: $p, listed in repro-files.txt, is not in the reproduction commit $sha" >&2; exit 1; }; git --literal-pathspecs diff --quiet "$sha" -- "$p" || { echo "green: $p changed since the reproduction commit $sha; restore it and fix the code instead" >&2; exit 1; }; done || exit 1; sh '_bmad-output/issues/126/repro.sh'
Exit code: not recorded

green: backend-api/tests/unit/test_git_merge_diverged_log.py changed since the reproduction commit 848355550203d3fc4414844d9dfefb34776b06aa; restore it and fix the code instead
