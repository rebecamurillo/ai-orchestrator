---
status: done
---

## Auto Run Result

Status: done

Checks:

1. **Root cause:** the change replaces the unconditional `DIRTY` park at
   `git_worktree.py:215-222` (origin/main), the location ANALYSIS.md names, with
   `_keep_leftover` (`git_worktree.py:248`). It follows amended AD-14
   (`ARCHITECTURE-SPINE.md:264`). No code is special-cased for the test input.
2. **Reproduction shows the defect:** with `git_worktree.py` temporarily restored to
   `origin/main`, `repro.sh` gave 3 failed, 4 passed. With the fix restored it gave 7 passed.
   The tree was left exactly as found; `git status --short` was identical before and after.
3. **Nothing unrelated:** the hunks are the fix in `git_worktree.py`, the three declared
   revisions in `test_git_worktree_executor.py`, and the new e2e file
   `tests/e2e/test_worktree_leftover.py` (ANALYSIS.md says `e2e: yes`). There is no
   formatting churn and no dependency, CI or config change.
4. **Existing tests:** only the three tests in ANALYSIS.md's blast radius changed. Each cites
   #142, the Operator decision and the 2027-01-01 date. Each new assertion set is at least as
   strong as the old one: the refusal test keeps all its assertions and adds no-stage and
   no-commit checks, and the other two assert the done reason, the `stage`/`commit` calls and
   `sync`/`worktree_add`.
5. **Rules:** layering holds. The fix is in `application/` and calls only ports and
   `rules/`, and `make lint` passes, including import-linter and test pairs. Comments are
   dated rulings, not narration. No secrets appear.
6. **Edge cases:** the following are all handled and unit-tested:
   - a merge in progress or unmerged paths
   - a protected anchor
   - `GitError` from merge_in_progress, stage or commit
   - a clean tree
   - a status read only once
   - submodules left out: `ignore_submodules` on the status, and root-scope `stage`
   - untracked directories: the adapter's `--untracked-files=all` names the files, so the
     anchor check sees them

   A concurrent holder is out of scope here because the `held_by` backstop returns earlier.
   The "(N files)" count is the number of porcelain lines, so a rename counts as one. It is
   cosmetic and not changed.
7. **Reproduction unchanged:** the first reproduction commit is `18e021b7`.
   `git diff 18e021b7` touches only `git_worktree.py` and `test_git_worktree_executor.py`,
   plus the untracked e2e file. There is no conftest, fixture, marker or runner-config
   change, and `repro.sh` and `test_git_worktree_leftover.py` are untouched.

Findings needing a fix: none. Nothing was edited apart from PR.md and this marker.

Commands run by this review:
- `sh _bmad-output/issues/142/repro.sh`: 7 passed.
- `make lint`: exit 0.
- `make test`: exit 0. Backend: 16506 passed, 2 skipped. web-client: 4083 passed.
  dashboard: 929 passed.

Not run: the new e2e case. It needs `make e2e` on a working stack; the fix Run's `aio-e2e`
backend exited with code 127 before pytest.
