---
number: 111
title: "Initiative merged check: a false merged cannot be undone; branch names are not quoted; a deleted branch never reads merged"
state: "open"
labels: ["bug", "issue-bugfix", "P3"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/111"
created_at: "2026-12-25T22:02:48Z"
updated_at: "2027-01-01T11:01:41Z"
fetched_at: "2027-01-02T00:10:35.987793Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
Follow-up of #56 and its fix #57 (review of 2026-12-25).

1. **A false merged is reachable and cannot be undone.** GitHub's compare answers `identical` for a branch with no commit of its own. A build Run that ends `done` without committing anything (every story skipped or already done: `git.commit` with nothing to commit ends `done`, `git.push` pushes the branch unchanged, `pr.link` records the link whatever was pushed) is read as merged at the next pass. `pr_merged_at` then makes the initiative terminal: reopen and cancel are refused, and no route clears it. Rare (a build that does work moves the branch ahead), but only the database can repair it. Options: record the pushed head on the Run and require it; or an operator route to mark and unmark merged (option 2 of #56, an API contract change).
2. **A `#` in a branch name cuts the compare request** (`infrastructure/github/pull_requests.py`): httpx treats what follows as a fragment, so another branch is compared. `%` passes through unescaped too. Fix: `urllib.parse.quote(name, safe="/")` on base and head. Branches made from slugs carry neither character.
3. **A branch deleted after it landed stays unknown** (compare answers 404), and a branch landed by squash or rebase without a pull request reads `diverged`: neither ever reads merged. Needs the head sha on the Run.
4. The compare answer carries commits and file patches; `per_page=1` trims the commit list.

Item 2 alone is a unit-testable defect, ready for `issue-bugfix` if split out. Items 1 and 3 need the decision above.
```

## Comments

### Comment by BeckyM-ai (COLLABORATOR), 2027-01-01T11:01:39Z

```text
Decision 2027-01-01 (Operator, on the lead's recommendation): fix items 1, 2 and 4. Item 1 is fixed by not marking a wrong "merged" in the first place. Items 2 and 4 are fixed in the compare request. Item 3 is dropped.

**State on main (808ec9a3):** all three items are still true.
- Item 1: `application/jobs/initiative_pr_check.py:92-98` falls back to `contained()`, which reads `identical` and `behind` as merged (`infrastructure/github/pull_requests.py:14`, `:59-60`). A build branch with no commit of its own reads `identical`. `pr_merged_at` is then set (`initiative_pr_check.py:106`). Reopen and cancel refuse it (`use_cases/initiative_reopen.py:36`, `use_cases/initiatives.py:265`), and nothing clears it. The Run already records what is needed: its own repository row (`path` `.`) holds `base_tip`, written at creation (`use_cases/run_records.py:115-139`), and `head_pushed`, written by `git.push` (`steps/git_push.py:136`, `steps/records.py:108-120`).
- Item 2: `pull_requests.py:11` and `:52` put `base` and `head` into the URL as they are. A `#` starts a fragment, and a `%` is not escaped.
- Item 4: the compare request sends no `per_page` (`pull_requests.py:51-54`), so the full commit list comes back.

**Expected**
- Item 1: the pass does not mark an initiative merged when the build Run's `.` record has both `base_tip` and `head_pushed` known and equal (the Run pushed no commit). When either is unknown, the pass behaves as today. Test: a done build Run with `head_pushed == base_tip` and a compare answer `identical` leaves `pr_merged_at` null. The same Run with a different `head_pushed` is marked merged, as today.
- Item 2: `base` and `head` are quoted with `urllib.parse.quote(name, safe="/")` before they go into the compare URL. Test: a branch `feat/a#b` or `feat/50%` reaches the transport as `feat/a%23b` / `feat/50%25`.
- Item 4: the compare request sends `per_page=1`. Test: the request the transport sees carries it. The `status` reading does not change.

**Out of scope**
- Undoing a "merged" already stored. This needs a new write route for `pr_merged_at`, and the spine names the job as its only writer. That is a separate decision, not part of this Run.
- Item 3 (a deleted branch, or a squash or rebase landing without a pull request, never reads merged): dropped.
- No change to `merged()` (the pull-request search), to the status rules, or to the compare URL `pr.link` records.

Ready for `issue-bugfix`.
```
