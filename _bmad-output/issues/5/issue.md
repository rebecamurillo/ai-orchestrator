---
number: 5
title: "Reused worktree/branch after cancel is never fast-forwarded to origin, so the next Run parks push_rejected"
state: "open"
labels: ["bug", "issue-bugfix", "P2"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/5"
created_at: "2026-10-12T19:12:51Z"
updated_at: "2026-12-27T20:16:54Z"
fetched_at: "2026-12-29T21:53:52.776329Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

````text
## What happens

`cancel` leaves the base clone's **local** branch ref and its worktree in place — `worktree_gc` retains a terminal Run's worktrees for `WORKTREE_RETENTION_DAYS` (7). A later Run on the same branch **reuses that local branch and never fast-forwards it to `origin`** in `mode: attach`. Any push to the branch in between therefore guarantees a `push_rejected` · `sync: branch diverged` park on that Run's first story.

The existing "never push to the initiative branch while a Run is live" rule does not cover this: nothing was live.

## Reproduced twice in one session

Hub `les-martines-app-brain`, branch `initiative/v2.0.0-improvements`, `base_branch: develop`.

**First occurrence.** Run `01a0dfe8` parked on a bad install command and was cancelled at $0. Its worktree and the base clone's local branch stayed at `418bf65`. I pushed the fix `e64597c`, then started Run `01a0dfeb`. Its plan was correct (resolved from `e64597c` — `setup` passed), but the worktree was still on `418bf65`, so the first story's commit landed on the old base:

```
$ git -C base branch -vv
+ initiative/v2.0.0-improvements 3179fdf [origin/initiative/v2.0.0-improvements: ahead 1, behind 1]
```

→ `epics[0].stories[0].sync` parked `push_rejected` · `sync: branch diverged`.

**Second occurrence.** Run `01a0dfeb` later died (#25). Its worktree was in sync with `origin` at that point, so pushing the scoped `epics.yaml` left it merely *behind* — which `git.sync` would fast-forward cleanly. But Run `01a0e1f3`'s `spec-gate` committed **before** any `sync` row runs, on the stale base, producing `ahead 2, behind 1` and a second divergence.

That ordering matters: in `initiative-hub-epic@1` the rows are `branch → setup → baseline → spec-gate → stories[n].sync`, so `spec-gate` can commit before the branch has ever been synced.

## Why `git.sync` cannot fix it

`git.sync` is fetch + fast-forward only, correctly so (`push_rejected` on a non-ff is the documented behaviour). The problem is upstream of it: the worktree should not start on a stale ref. Both times the fix was manual — rebase the local commits onto `origin`, then `retry`.

## Suggested fix

`git.worktree` with `mode: attach` should fast-forward the reused local branch to `origin/{branch}` when it can (and park with a clear reason when it cannot) before any step runs in it. Alternatively `cancel` should drop the local branch ref when the Run created it, so the next Run cuts fresh from `origin`.

Related: #25 (the cancel that started this), #26.

---
Migrated from https://github.com/OptimAI-labs/ai-orchestrator/issues/27 (OptimAI-labs/ai-orchestrator #27).
````

## Comments

### Comment by BeckyM-ai (COLLABORATOR), 2026-12-25T21:24:25Z

```text
Triage 2026-12-25, against main 33983a0e.

**State:** partly fixed. Done: `cancel` removes the Run's worktrees, and a fresh checkout fast-forwards the local branch to its origin head (7226129a).
**Remaining:** (1) a clean worktree kept from a failed or done Run (`WORKTREE_RETENTION_DAYS`) is reused as it is, with no sync to origin (`application/steps/git_worktree.py:178-189`); (2) on a diverged branch the fast-forward in `worktree_add` fails silently and nothing parks.
**Impact:** whenever someone pushes to the branch after a failed Run, the first story of the next Run parks `push_rejected` and the rescue is a manual rebase.
**Scope for a Run:** the two remaining paths. Reproduction with the fakes: a clean worktree is reused while origin is ahead; today no fast-forward and no park.
**Type / priority:** defect (AD-7: the attached branch is at its origin head), P2. Ready for `issue-bugfix`.
```

### Comment by BeckyM-ai (COLLABORATOR), 2026-12-27T20:16:54Z

```text
New occurrence, 2026-12-27, on 1.0.0-beta.15, with a different effect: a merge Run on a hub's default branch (`mode: attach`).

## What happened

- The Run reused an existing worktree of the default branch. Its HEAD was 226 commits behind `origin`.
- The package's merge template (version 1) has an agent row that runs a trial merge against HEAD. With a stale HEAD, every path already on `origin` looked like a change outside the initiative folder, and the agent wrote `blocked`. The deterministic row before it compares `origin/*` refs and had passed.
- The operator answered the park. The re-dispatch of the agent row then put commits on the local default branch, so it diverged from `origin`.
- Recovery was manual: reset the worktree to `origin`, then `skip_step` on the agent row.

## What the code shows at v1.0.0-beta.16 (read, not run)

- `application/steps/git_worktree.py`, `_open_worktree`: an existing worktree is only checked for dirt. A clean one is reused as is. Nothing fast-forwards it. The fast-forward in `infrastructure/git/worktrees.py` (`worktree_add`) runs only when a new worktree is created.
- `application/steps/agent_workdir.py`, `wip_commit`: on any re-dispatch of an agent row, a non-empty `git status` is swept with `git add -A` into a `wip: step … (interrupted)` commit on the checked-out branch. In an attached worktree that branch is the default branch. A plain agent row writes no `.orchestrator/.gitignore`, so a report file under `.orchestrator/` is swept too when the repository does not ignore that folder.
- `infrastructure/git/catch_up.py`: when the local branch is ahead of or diverged from `origin`, catch-up returns without moving anything and without a message. `git.merge` then merges onto the diverged branch. The operator first hears of it at `git.push` (`push_rejected`, with a reason).

## What this adds to the issue

1. The stale reused worktree does not only end in `push_rejected`: any row that reads HEAD gives a wrong answer first.
2. A second way for an attached branch to diverge: the wip sweep of an agent row.
3. A diverged attached branch is silent until the push.

The default package's merge template (version 2, since #98) has no agent row and checks `origin/*` only, so it does not hit 1 or 2. A package still on a version 1 merge template does. The fix proposed above (fast-forward the reused branch in `git.worktree` with `mode: attach`, park with a reason when it cannot) covers all three, whatever the template.

Not checked: the git log of the Run itself; the commit subjects reported match the wip and prepare commits.
```
