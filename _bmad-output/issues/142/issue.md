---
number: 142
title: "A Run that fails after a row wrote an uncommitted file leaves a dirty worktree: the next Run on that branch stops at checkout with no way out"
state: "open"
labels: ["bug", "issue-bugfix", "P2"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/142"
created_at: "2027-01-01T03:56:50Z"
updated_at: "2027-01-01T14:02:06Z"
fetched_at: "2027-01-01T14:53:36.076500Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

````text
Seen on a production instance (1.0.0-beta.17), 2026-12-31, with the `issue-bugfix` workflow.

## What happened

1. Run `01a2ce0d` (`issue-bugfix`, issue 130, branch `fix/130-commit-guard-quoted-path`) went `checkout` → `issue` → `setup` → `baseline`. The `baseline` row (`make test`, `on_fail: fail`) failed on a flaky unit test (#123), so the Run ended `failed`. By then the `issue` row (`issue.read`) had written `_bmad-output/issues/130/issue.md` into the worktree. Nothing had been committed.
2. A new Run `01a2ce3f` on the same branch stopped at `checkout`: `misconfigured · worktree dirty: /work/…/wt/fix/130-commit-guard-quoted-path`. Its step log:

   ```
   > status /work/…/wt/fix/130-commit-guard-quoted-path True
     ?? _bmad-output/issues/130/issue.md
   ```

   The stop admits `retry`, `skip_step` and `cancel`. `retry` meets the same file; `skip_step` would run on the leftover tree.
3. The way out was a third Run on a different branch name.

## Why it matters

A Run that fails or is cancelled after a row wrote an uncommitted file leaves its worktree in a state that blocks every later Run on that branch, and no signal recovers it: the operator must pick another branch name or clean the instance's disk by hand. With `issue-bugfix` the window is wide, because `issue.read` writes before the first commit and the baseline can fail on anything red on the base branch (#3).

## Expected (to decide)

One of:

- a Run that ends `failed` or `cancelled` leaves its worktree clean (remove untracked files the Run wrote, or remove the worktree as a cancel already does for some kinds);
- `git.worktree` in attach mode, on a branch with no commit of its own and only untracked files, starts clean instead of stopping;
- the `worktree dirty` stop admits an answer that discards the listed files, naming them.

Related: #3 (a red baseline ends the Run), #7, #126. A sibling case was seen in November 2026: a cancelled Run whose local branch kept unpushed commits, which the next Run in attach mode picked up.

Not verified: which of the three the current code is closest to; whether a cancel (as opposed to a failure) leaves the same file.
````

## Comments

### Comment by BeckyM-ai (COLLABORATOR), 2027-01-01T14:02:03Z

```text
Decision 2027-01-01 (Operator, on the lead's recommendation): `git.worktree` keeps what an ended Run left uncommitted in a `wip:` commit and reuses the worktree, instead of stopping; no new signal, answer or setting.

**State on main (808ec9a3):**
- `git.worktree` stops `misconfigured · worktree dirty` on any leftover (`application/steps/git_worktree.py:208-222`). No other Run holds the path at that point: the row already refused a worktree that a non-terminal Run holds (`git_worktree.py:144-151`).
- A **cancel** does not leave the file. It removes every worktree of the Run with `--force` and deletes a branch the Run created and never pushed (`application/use_cases/signals.py:186-202`, `infrastructure/git/worktrees.py:367-379`).
- A **failed** or **done** Run keeps its worktree as it is. `worktree_gc` removes it with `--force` only after `worktree_retention_days` (default 7), and keeps the branch (`application/jobs/worktree_gc.py:86-105`, `infrastructure/settings.py:158`). Until then every Run on that branch stops at checkout.
- The engine already keeps leftovers this way elsewhere: an `agent` re-attempt commits a dirty tree as `wip: … (interrupted)` before it dispatches (`application/steps/agent_workdir.py:198-204`, `222-240`).

**Expected**
- When the worktree already exists and is dirty (`status(ignore_submodules=True)`), `git.worktree` stages the tree and commits it at the root with a fixed subject, for example `wip: leftover of an earlier run`. Then it reuses the worktree as it does for a clean one. It commits nothing inside a submodule.
- The step log lists each committed path (the `status` lines it already writes). The `done` reason says so, for example `reused worktree · leftover committed (N files)`.
- Today's `worktree dirty` stop is kept, with the same reason and admitted signals, in three cases:
  - a merge is in progress or the index has unmerged paths;
  - a leftover path is a protected anchor (the `protected_paths` port that `git.commit` uses);
  - the commit fails. The park carries git's output.
- No file is deleted, and no worktree is removed or re-created. Cancel and `worktree_gc` are unchanged.
- Tests, against the fake git:
  - a leftover untracked file: the row is `done` and the commit holds the file;
  - a leftover anchor: the row stops;
  - a merge in progress: the row stops;
  - a clean worktree: the row is reused with no commit, as today.

**Out of scope**
- Cleaning the worktree when a Run ends `failed` or `cancelled`.
- A new signal, answer payload or setting.
- Deleting or resetting a local branch.
- A retry of the checkout row.
- The case where a branch is left locally after its worktree is gone. That is a separate issue if it is real.
- Any edit to the spine. The Operator approved the amended sentence on 2027-01-01 and it is added by #152: "a dirty worktree that no running Run holds is not refused: its leftover is kept in a `wip:` commit and the worktree is reused. It is still refused when a merge is in progress, when a leftover path is a protected anchor, or when that commit fails." The Run never edits the spine. If the Run finds the spine and this note in conflict, it stops and asks.

Ready for `issue-bugfix`.
```
