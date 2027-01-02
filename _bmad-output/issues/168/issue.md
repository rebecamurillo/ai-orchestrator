---
number: 168
title: "Follow-ups of #145: a terminal-poll fire ends on a cancelled Run, a Gateway read stamped late, a lock held across ls-remote, a stale write in the worktree collector"
state: "open"
labels: ["bug", "issue-bugfix", "P3"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/168"
created_at: "2027-01-02T03:44:28Z"
updated_at: "2027-01-02T03:44:28Z"
fetched_at: "2027-01-02T04:44:55.699929Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
Found in the review of #167 (issue #145), read from the code at that pull request's head. Items 1 and 2 were also run with the repository's fakes; nothing was run against Postgres.

1. **A Run cancelled during a terminal-poll fire stops the rest of the fire.** `application/jobs/terminal_poll.py`, `_poll_one`: when the clean-poll count reaches its threshold and the Run was cancelled meanwhile, the counter write is now correctly skipped (#167), but the row still records the attempt's end sha and sends `terminal_resume`. The signal raises `Conflict`, nothing in `run_terminal_poll` catches it, and every Run later in that fire's list goes unpolled until the next fire (30 s). The Run stays `cancelled`, so no status is lost. Expected: the resume is not sent when the Run is no longer polled, and one Run's refusal does not end the fire for the others.

2. **A Gateway read can be stamped later than it was taken.** `application/use_cases/spend.py`, `reread_gateway_for_run` (since #167) and `record_attempt_spend` (since #144): the Gateway is read before the Run's lock is taken, but the read's `read_at` is the clock inside the lock. The newest read by `read_at` is the one the figures use. Timeline: a calculation reads the Gateway at t0; the walker's late spend write reads a fresher figure at t1 and commits; the calculation then stamps its older figure as t2, and the older figure wins. Reachable when a Run is cancelled during an attempt. Expected: each read carries the time it was taken.

3. **The `start` signal holds the Run's lock across a network call.** `application/use_cases/signal_run.py`, `_start_saved_run`: it takes the Run's lock, then runs pre-flight, which calls `Git.ls_remote` on the remote. A cancel or a detail read of that saved Run waits on the remote. Same shape as #145 item 2. Expected: the network reads happen before the lock.

4. **The worktree collector writes back a full stale copy of the Run.** `application/jobs/worktree_gc.py`: it writes `worktrees_removed` on a copy listed without the lock, after git and file work. Only terminal Runs qualify, so no status can be lost; a concurrent label or `last_opened_at` write could be. Expected: re-read under the lock and write the one field.

Also noted, for the Operator: AD-8's list of lock holders in the spine does not name the dependency park's re-read, the terminal-poll counter or the Gateway re-read, and the rule "no lock is held across a Gateway call" is written only in code comments.

Type / priority: defect, P3. Items 1 and 2 first.
```

## Comments

(no comments)
