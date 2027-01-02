---
number: 172
title: "Two narrow windows left after #171: end_sha written on a Run cancelled a moment earlier, a Gateway read stamped at the start of its call"
state: "open"
labels: ["bug", "issue-bugfix", "P3"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/172"
created_at: "2027-01-02T05:29:14Z"
updated_at: "2027-01-02T05:29:14Z"
fetched_at: "2027-01-02T09:48:32.780607Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
Found in the review of #171 (issue #168), read from the code at that pull request's head and run with the repository's fakes. Nothing was run against Postgres. Both are narrower forms of what #168 fixed.

1. **The terminal poll can still write `end_sha` on a Run cancelled a moment earlier.** `application/jobs/terminal_poll.py`: `_store` commits the clean-poll counter under the Run's lock and releases it; `_record_end_sha` then reads `git.head_sha` and writes the attempt's `end_sha` with no lock and no status check. A cancel that lands between the two leaves the Run `cancelled` (the resume is refused and logged, since #171) but the `end_sha` is written. Expected: the head is read before `_store`, and `end_sha` is written inside `_store`'s locked unit of work, in the same commit as the counter.

2. **A Gateway read is stamped when its call starts, not when it returns.** `application/use_cases/spend.py`: since #171 each read carries a time taken before any lock, which fixes the timeline of #168. But the time is taken before the call. A slow read that starts first and returns last holds the fresher figure with the older stamp, and loses. Expected: the time is taken right after the call returns. The reproduction test of #168 (`tests/unit/application/test_spend_read_time.py`) moves its fake clock inside the call, so it forces the weaker placement and has to be revised with this change. The id that breaks ties is minted inside the lock; minting it next to the time would order same-tick reads by read order.

Also noted: one poll that raises something other than a `DomainError` (a `GitError`, a database error) still ends the fire for the Runs after it. That is a failure reported, not hidden; a worktree that stays broken would starve the later Runs on every fire.

Type / priority: defect, P3.
```

## Comments

(no comments)
