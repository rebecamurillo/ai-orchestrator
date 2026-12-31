---
number: 2
title: "accepted_paths is a permanent Run-wide grant: one AD-17 accept exempts a test file for the rest of the Run"
state: "open"
labels: ["bug", "issue-bugfix", "P2"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/2"
created_at: "2026-10-12T19:12:45Z"
updated_at: "2026-12-31T18:07:32Z"
fetched_at: "2026-12-31T18:07:58.543848Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

````text
## Summary

`run.accepted_paths` is Run-scoped and permanent. One `continue` on a `protected_path` park exempts that file from AD-17 checking for the entire remaining life of the Run. On a long Run this silently erodes the guard: the Operator approved one reviewed diff, and got a blanket grant covering every later attempt by every later agent.

## Observed

Hub Run `01a0d2aa` (`initiative-hub`, 221 steps, 8 epics). By epic 6 the column held **17 paths**, each admitted by a single earlier accept:

```
repos/application/client/src/hooks/db/index.test.ts
repos/application/client/src/hooks/auth/index.test.tsx
repos/application/client/src/utils/analytics/analytics.test.ts
repos/application/client/src/features/analytics/... (7 more)
repos/backoffice/src/hooks/db/reports.test.tsx
...
```

Concrete consequence, epic 6 / story `wave1-core-events-03`. Commit `1e55ab16` touched two test files:

| file | change | flagged? |
| --- | --- | --- |
| `server/functions/tests/handlers/users.test.js` | **+96, additive only** | yes — parked for review |
| `client/src/hooks/auth/index.test.tsx` | **3 tests → 2, assertions removed** | no — in `accepted_paths` |

The review the Operator was shown was the additive new file. The file that actually removed assertions — the one hard rule 1 exists for — went through unreviewed. (In this instance the removal was legitimate: the story moved `account_activated` from a client listener to the server handler, and the same commit added five server tests. That was luck, not the guard working.)

## Why the current behaviour is wrong

An accept answers a specific question: *"is this diff, in this file, for this story, a legitimate consequence of a declared behaviour change?"* It is not an answer to *"may any future agent revise this file for any reason for the next 200 steps?"* — but that is what it currently grants.

The risk grows with Run length, which is backwards: the longer the Run, the more files are exempt and the less AD-17 covers. A 221-step Run ends with a materially weaker guard than it started with.

Note the other half of the scoping works correctly and should be left alone: a path is protected when it **existed at the Run's base sha**. Files the Run itself creates are not protected, which is right — verified in the same Run (`users.test.js` absent at base → flagged; `useUser.test.ts` created by the story → not flagged).

## Proposal

Scope an accept to the unit of work that earned it, not the Run:

1. **Preferred — scope to the story (or step).** Record accepts as `(path, story_id)` (or `(path, step_run_id)`) instead of a bare path list. A later story touching the same file parks again, which is correct: it is a new diff and a new question.
2. **Minimum — make the grant visible.** Surface `accepted_paths` in the Run detail API and in the UI, with who accepted each path and at which step, so the Operator can see how wide the exemption has grown. Today it is only inspectable by querying the `run` table directly.
3. **Consider — let an accept be narrowed or revoked.** A signal payload flag (`scope: "story" | "run"`) would let the Operator deliberately grant the wide form when they actually mean it (e.g. a file a whole epic is rewriting), while defaulting to the narrow one.

Option 1 changes the meaning of the stored column, so it needs a migration and a decision on how existing rows are read; option 2 is additive and worth doing regardless.

## Related

- AD-17, hard rule 1 in `AGENTS.md`
- #23 (SOS agent) — same Run, same review session; independent of this

---
Migrated from https://github.com/OptimAI-labs/ai-orchestrator/issues/24 (OptimAI-labs/ai-orchestrator #24).
````

## Comments

### Comment by BeckyM-ai (COLLABORATOR), 2026-12-25T21:24:19Z

```text
Triage 2026-12-25, against main 33983a0e.

**State:** still open. The spine scopes an accept to the story frame (AD-17: "excluded from every later check in the same story frame"); the code keeps one Run-wide list: `continue` appends to it (`application/use_cases/signal_effects.py:153-156`) and every later check excludes it (`steps/agent_tail.py:269`, `steps/git_commit.py:132,167`).
**Impact:** on a long Run the test guard weakens silently: a later story can remove assertions from an accepted file and no one reviews it.
**Scope for a Run:** an accept holds for its story frame only. Reproduction: accept a path in story frame 1, hit the same path in frame 2, a `protected_path` park must follow. Rows recorded before the fix are read as Run-wide; the API field keeps its `list[str]` shape.
**Type / priority:** defect (code against AD-17), P2. Ready for `issue-bugfix`.
```

### Comment by BeckyM-ai (COLLABORATOR), 2026-12-31T18:07:32Z

```text
Triage update 2026-12-31, against main 7e60b03b (after #120, PR #129).

Since #120 every row is bound the anchor rule, also a row outside any `for_each`. The scope for the Run is therefore stated for both cases:

- an accept taken while a row **inside a story frame** is parked holds for that story frame only (AD-17 as written);
- an accept taken while a row **outside any loop** is parked holds for the later rows outside any loop of the same Run (the `issue-bugfix` and `issue-improvement` rows after an accepted file must still pass), and never for a row inside a story frame;
- the `writes` exemption added by #120 is separate and unchanged.

The line numbers in the note above are from 33983a0e and have moved. Do not edit `AGENTS.md` or the architecture spine: AD-17 already says "in the same story frame".
```
