---
number: 135
title: "Git steps name every failure 'diverged', 'conflict' or 'rejected'; a failed ls-remote reads as 'no upstream' and the step ends done"
state: "open"
labels: ["bug", "issue-bugfix", "P2"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/135"
created_at: "2026-12-31T21:46:28Z"
updated_at: "2027-01-01T11:05:22Z"
fetched_at: "2027-01-01T12:57:35.469636Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
Found by the independent review of #134 (the fix for #108), read against main after #134's change. #108 made a git **timeout** say "timed out". Every other git failure in the same steps still gets one fixed reason, and one failure is not reported at all.

## 1. A failure that is not a timeout is named after something that did not happen

| Step | Site | What the Operator reads | Example where it is wrong |
|---|---|---|---|
| `git.sync` | `application/steps/git_sync.py`, the handler of the fetch and of `merge --ff-only` | `sync: branch diverged` (park `push_rejected`) | a revoked token: `git fetch origin <branch>` exits 128 "Authentication failed" |
| `git.push` | `application/steps/git_push.py`, the sync that runs on a `retry` signal | `sync: branch diverged` | same |
| `git.push` | `git_push.py`, the push itself (root and `workdir`), through `rejected()` | `push rejected` | an authentication or network failure of `git push`: no remote refused anything |
| `git.merge` | `application/steps/git_merge.py`, through `_conflict` | `merge conflict: X into Y` (park `merge_conflict`) | a failed fetch, a failed `merge --abort`, or a catch-up `merge --ff-only` refused because an untracked file would be overwritten: no conflicted file exists |
| `git.worktree` | `application/steps/git_worktree.py`, `fetch_base` | `base clone failed` | the clone exists and the fetch failed |

Effect: the Operator acts on the wrong cause. For `merge_conflict` the engine also treats the stop as a merge session (`rules/session.py`) on a conflict that does not exist, and the initiative page prints "merge conflict" with an empty file list and "could not resolve 0 file(s)" (`web-client/src/lib/initiative/stops.ts`), because the banner is chosen from the park kind alone and does not show the reason.

Expected: the reason says what git reported (the failing command and git's own last line are already in the step log); a conflict is claimed only when unmerged paths exist; "diverged" only when the fast-forward was refused for divergence; "rejected" only when the remote rejected the push.

## 2. A failed `ls-remote` reads as "origin does not hold the branch"

`infrastructure/git/worktrees.py` (`_origin_holds`) and `infrastructure/git/catch_up.py` run `ls-remote` through `_attempt`; a non-zero exit returns `None`, which the callers read as "no upstream".

Scenario: the token is revoked. `git.sync` ends `done · no upstream · no-op`, and `git.merge` ends `done · no upstream · no-op` with nothing merged. Neither stops, and the Run goes on as if the merge had happened. A timeout is different: `_attempt` re-raises it.

Expected: an `ls-remote` that fails (non-zero exit that is not "the ref is absent") stops the step with git's message.

## 3. Small, same area

- `worktrees.py` `_with_conflicts` rebuilds the `GitError` without `timeout_seconds` when unmerged paths exist, so a merge that timed out with unmerged paths would still read "merge conflict".
- `git.worktree` in attach mode: a catch-up that timed out ends `done` with "not fast-forwarded to origin/{branch}, left as it is", with no mention of the timeout.
- A timed-out push still uses up one declared `retry.max`; if the first push did land before the kill, the retry ends `done · pushed after 1 sync`.

## Scope note

Reason text and the silent no-op only. A new park kind for a timeout, an automatic retry and a configurable limit are #50's subject, not this issue's. AD-13 and the PRD's reason table name one reason per park kind; a second reason under a kind follows the precedent of `submodule update timed out`.

Not verified by running: all of the above is from reading the code; none was reproduced against a real remote.
```

## Comments

1 comment(s) by people who are not the repository's owner, members or collaborators were left out.

### Comment by BeckyM-ai (COLLABORATOR), 2027-01-01T11:05:20Z

```text
Decision 2027-01-01 (the lead, on the Operator's instruction to fix the remaining issues with no new behaviour): a git failure is named by what git reported, a failed `ls-remote` stops the step, and no new park kind, signal or setting is added.

**State on main (808ec9a3):** all three parts are still true. #108 only split out the timeout.
- `git.sync`: `sync_failed` returns `sync: branch diverged` for every non-timeout error (`application/steps/git_sync.py:96-100`); the retry sync of `git.push` uses it too (`git_push.py:123-127`). The declared-retry sync already says `sync before retry failed` (`git_push.py:164-171`).
- `git.push`: every non-timeout push error goes through `rejected()` (`git_push.py:174-177`, `251-275`), which falls back to `push rejected`.
- `git.merge`: every `GitError` becomes `_conflict` (`git_merge.py:114-119`, `132-151`), park `merge_conflict`. That kind opens a merge session on an initiative Run (`application/rules/session.py:141`), and the web banner is chosen from the kind alone (`web-client/src/lib/initiative/stops.ts:32`, `118`).
- `git.worktree`: a failed `fetch_base` on an existing clone reads `base clone failed` (`git_worktree.py:191-197`).
- `_origin_holds` (`infrastructure/git/worktrees.py:99-102`) and `catch_up` (`infrastructure/git/catch_up.py:46-48`) use `_attempt`, which turns every non-timeout exit into `None` (`subprocess_git.py:370-381`). So a revoked token gives `done · no upstream · no-op` in `git.sync` (`worktrees.py:176`) and in `git.merge` (`worktrees.py:211`).
- `_with_conflicts` rebuilds the `GitError` without `timeout_seconds` (`worktrees.py:382-399`). An attach catch-up that timed out ends `done` with `LEFT_AS_IS` and no word of the timeout (`git_worktree.py:238-250`).

**Expected**
- The origin-holds question uses `git ls-remote --exit-code --heads origin -- refs/heads/{branch}`. Exit 0: held. Exit 2: not held (the existing no-op). Any other exit raises the `GitError`. This applies in `_origin_holds` and in `catch_up`.
- `git.sync`: `sync: branch diverged` only when the fetch succeeded, `merge --ff-only` failed, and `HEAD` is not an ancestor of the fetched head. Any other failure reads `sync failed: {git's last output line}`. Same words for the retry sync of `git.push`. Park kind stays `push_rejected`.
- `git.push`: `push rejected…` only when git's output has a `! [rejected]` or `! [remote rejected]` line. Otherwise `push failed: {git's last output line}`. Park kind stays `push_rejected`.
- `git.merge`: `merge conflict: X into Y` and park `merge_conflict` only when unmerged paths exist after the failure. Any other failure parks `misconfigured` with `merge failed: {git's last output line}` (AD-13 writes `merge_conflict` "on a conflicted merge"; both kinds admit `retry` and `cancel`).
- `git.worktree`: a failed fetch of an existing base clone reads `base fetch failed`; a failed clone keeps `base clone failed`.
- `_with_conflicts` keeps `timeout_seconds`; a timed-out merge reads `merge timed out…` even with unmerged paths. A timed-out attach catch-up says `timed out after N s` in its `done` reason.
- The quoted git line is the adapter's redacted output, cut at 300 characters like `REJECTED_BECAUSE`. The full output stays in `output_ref`.
- One failing test per case above, against the fake git or a local bare repository. No network.

**Out of scope**
- A new park kind, an automatic retry, a configurable timeout, or a change to how a timed-out push uses `retry.max` (#50).
- Any change to the web banner beyond what the new park kind already gives.
- Any edit to the spine or the PRD reason table; the new reasons follow the `submodule update timed out` precedent.

Ready for `issue-bugfix`.
```
