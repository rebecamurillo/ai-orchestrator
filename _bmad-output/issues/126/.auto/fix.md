---
status: in-progress
---

## Auto Run Result

Status: done

When the catch-up before a `git.merge` row leaves the checked-out branch diverged from
`origin/{branch}`, the row now writes one line to its step log:
`diverged: not fast-forwarded to origin/{branch}, left as it is`. The row's status, reason,
park and `output_ref` stay the same in every case. The conflict path makes no new call.
`Git.merge` and `catch_up` are unchanged. The fix adds one port method,
`Git.divergent_branch`.

If the `green` row fails and its only complaint is that
`backend-api/tests/unit/test_git_merge_diverged_log.py` changed since the reproduction
commit, that is the approved revision, which the lead skips the row for.

### Files changed

- `backend-api/src/orchestrator/domain/ports/git.py`: adds the port method
  `divergent_branch`.
- `backend-api/src/orchestrator/infrastructure/git/catch_up.py`: adds the function
  `divergent_branch(attempt, worktree)`. It runs `symbolic-ref`, then `rev-parse --verify`
  of `refs/remotes/origin/{branch}`, then two `merge-base --is-ancestor` checks. It fetches
  nothing and moves nothing.
- `backend-api/src/orchestrator/infrastructure/git/subprocess_git.py`: adds
  `SubprocessGit.divergent_branch`.
- `backend-api/src/orchestrator/application/steps/git_merge.py`: adds
  `DIVERGED = "diverged: " + LEFT_AS_IS` and `_divergent_or_none`, and writes the line after
  a merge returns. A `GitError` counts as `None`.
- `backend-api/tests/unit/fakes/git.py`: adds `FakeGit.divergent_branch`. With nothing
  scripted it answers `None`.
- New `backend-api/tests/unit/test_git_merge_diverged_fake.py`: executor cases on `FakeGit`.
- New `backend-api/tests/unit/test_subprocess_git_diverged.py`: adapter cases against real
  git.
- New `backend-api/tests/e2e/test_merge_diverged_log.py`: the e2e regression case.
- `backend-api/tests/unit/test_git_merge_diverged_log.py`: one line, in the `diverged_lines`
  helper. This is the revision the lead approved. Nothing else in the file changed.

No other existing test changed.

### Commands

- `sh _bmad-output/issues/126/repro.sh`: 4 passed.
- `make lint`: passed (exit 0).
- `make test`: passed (exit 0).
  - Backend: 16607 passed, 2 skipped.
  - web-client: 4083 passed.
  - dashboard: 929 passed.

### Not verified

- `make e2e` was not run, on the lead's instruction (issue #158).
- The new e2e case `backend-api/tests/e2e/test_merge_diverged_log.py` has never been run.
  The e2e lanes run in CI on the pull request.

### Pull request text

Fixes #126. When the catch-up before `git.merge` leaves the checked-out branch diverged from
`origin/{branch}`, the row's step log now says so in one line:
`diverged: not fast-forwarded to origin/{branch}, left as it is`. The row does not park and
is not refused. Status, reason, park and `output_ref` are unchanged.

This adds one new `Git` port method, `divergent_branch(worktree) -> str | None`.
`SubprocessGit` implements it through `catch_up.py`, and `FakeGit` implements it too.
`Git.merge` is unchanged.

The method is named `divergent_branch` rather than `diverged` because the step-log recorder
logs each port call by its method name. A `> diverged …` call line would itself read as a
divergence line.

#### Reproduction test revised after it was frozen

One line of the reproduction test `backend-api/tests/unit/test_git_merge_diverged_log.py`
was revised after it was frozen. The helper `diverged_lines` now keeps only the lines that
start with `diverged:`. Before, it kept every line that contained `diverged`.

Why: pytest names the test's `tmp_path` after the test (`test_a_merge_on_a_diverged_bra0`).
The step log names the worktree path in every `> head_sha <path>` and `> merge <path> …`
line, and those lines existed before this fix. So each of them contained "diverged", and
`diverged_lines(ctx) == [DIVERGED_LINE]` could never hold. The test asserted a state it can
never observe (hard rule 1 (c)).

The lead, acting for the Operator, approved this one change and no other. No assertion, no
test name and no other helper in that file changed.

The Run's `green` row compares the reproduction files with the reproduction commit, so it
cannot accept this revision. The lead skipped that row for this reason.

🤖 Generated with [Claude Code](https://claude.com/claude-code)

## Verify Failure

Command: sha=$(git log --reverse --format=%H --fixed-strings --grep='test: reproduce issue #126 (orchestrator)' 'origin/main..HEAD' | head -n 1); test -n "$sha" || { echo "green: this Run made no commit 'test: reproduce issue #126 (orchestrator)' to compare with" >&2; exit 1; }; for p in '_bmad-output/issues/126/repro.sh' '_bmad-output/issues/126/repro-files.txt'; do git --literal-pathspecs diff --quiet "$sha" -- "$p" || { echo "green: $p changed since the reproduction commit $sha; restore it and fix the code instead" >&2; exit 1; }; done; list=$(git show "$sha:_bmad-output/issues/126/repro-files.txt") || { echo "green: the reproduction commit $sha holds no repro-files.txt" >&2; exit 1; }; printf '%s\n' "$list" | while IFS= read -r p; do [ -z "$p" ] && continue; git cat-file -e "$sha:$p" 2>/dev/null || { echo "green: $p, listed in repro-files.txt, is not in the reproduction commit $sha" >&2; exit 1; }; git --literal-pathspecs diff --quiet "$sha" -- "$p" || { echo "green: $p changed since the reproduction commit $sha; restore it and fix the code instead" >&2; exit 1; }; done || exit 1; sh '_bmad-output/issues/126/repro.sh'
Exit code: not recorded

green: backend-api/tests/unit/test_git_merge_diverged_log.py changed since the reproduction commit 848355550203d3fc4414844d9dfefb34776b06aa; restore it and fix the code instead
