---
number: 126
title: "A diverged attached branch is not stopped or absorbed in one place: wip sweep on the attached branch, silent catch-up before git.merge"
state: "open"
labels: ["bug", "issue-bugfix", "P3"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/126"
created_at: "2026-12-29T23:39:08Z"
updated_at: "2027-01-01T11:01:44Z"
fetched_at: "2027-01-02T00:41:22.983476Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
Follow-up of #5, whose fix (#124) makes a `git.worktree` row with `mode: attach` fast-forward its branch to the origin head. Two points of that issue's second occurrence are not covered.

## What is left

1. **The wip sweep commits on the attached branch.** On a re-dispatch of an agent row, `application/steps/agent_workdir.py` (`wip_commit`) sweeps a non-empty `git status` with `git add -A` into a `wip: step … (interrupted)` commit on the checked-out branch. In an attached worktree of a default branch that commit makes the local branch diverge from origin. A plain agent row writes no `.orchestrator/.gitignore`, so a report file under `.orchestrator/` is swept too when the repository does not ignore that folder.
2. **A diverged attached branch is silent until the push.** `infrastructure/git/catch_up.py` returns without moving anything and without a message when the local branch is ahead of or diverged from origin; `git.merge` then merges onto the diverged branch, and the operator first hears of it at `git.push` (`push_rejected`, with a reason). Since #124 the `git.worktree` row says `not fast-forwarded to origin/<branch>, left as it is` when the divergence already exists at checkout, but one created during the Run is still silent.

## Why #124 does not park on divergence

A build Run's per-story `sync` row is a `git.merge`, which absorbs a diverged local branch. A park at `checkout` stopped Runs that succeed today, and `retry` repeated it.

## Triage, 2026-12-30

P3: the default package's merge template has had no agent row since #98, so point 1 no longer happens on a default branch with shipped templates; a package with its own agent row on an attached default branch can still hit it. `needs-decision`:

- **Point 1, recommended:** the wip sweep does not run in a worktree attached to the repository's default branch; the interrupted attempt's files stay uncommitted and the row says so. Alternative: sweep, but never files under `.orchestrator/`.
- **Point 2, recommended:** `git.merge`'s catch-up writes one line to the step log when it leaves a branch that is ahead or diverged. Alternative: park there for a default branch only.
```

## Comments

### Comment by BeckyM-ai (COLLABORATOR), 2027-01-01T11:01:43Z

```text
Decision 2027-01-01 (Operator, on the lead's recommendation): only point 2 is kept. When the catch-up before `git.merge` leaves a branch diverged from its origin head, the `git.merge` row's step log says so in one line. Nothing else changes.

**State on main (808ec9a3):** `SubprocessGit.merge` calls `catch_up` first and ignores what it returns (`infrastructure/git/worktrees.py:210`). `catch_up` returns `None` with no message in three cases (`infrastructure/git/catch_up.py:51-55`): the branch is ahead, the branch is diverged, or the branch is already at its origin head. The caller cannot tell these cases apart. The `git.merge` executor writes its step log through `logged(...)` and `recorder.lines` (`application/steps/git_merge.py:94`, `:121-123`), and no line there reports the catch-up. Since #124, `git.worktree` already writes `not fast-forwarded to origin/{branch}, left as it is` for a divergence that exists at checkout (`application/steps/git_worktree.py:111`, `:166-170`).

**Expected**
- When the catch-up leaves the checked-out branch diverged from `origin/{branch}` (each side has a commit the other lacks), the `git.merge` row's step log gets one line that names the branch and says "diverged". Reuse the wording of `git_worktree.LEFT_AS_IS` where it fits.
- No line is written when the branch is only ahead of its origin head. That is the normal state of a branch whose commits are not pushed yet, and a line there would be noise.
- No line is written when the branch was fast-forwarded, is already at its origin head, is not held by the origin, or is on a detached `HEAD`.
- The row's status, reason, park and merge result are exactly as today. Tests: one each for diverged, ahead and up to date, on the step log of a `git.merge` row.
- Keep the change inside the existing `Git` port methods if you can. If a new port method or a change to `Git.merge`'s return type is needed, say so in the pull request description.

**Out of scope**
- Point 1 (the wip sweep on an attached branch): dropped.
- No new park and no refusal on a diverged branch, at `git.merge` or anywhere else.
- No change to what `catch_up` moves, or to `git.worktree` and `git.push`.

Ready for `issue-bugfix`.
```
