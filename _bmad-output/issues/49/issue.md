---
number: 49
title: "Planner treats a done story file with unparsable frontmatter as not done: finished story silently planned for rebuild"
state: "open"
labels: ["issue-bugfix", "P2"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/49"
created_at: "2026-11-30T22:34:39Z"
updated_at: "2026-12-25T21:24:31Z"
fetched_at: "2026-12-29T20:37:34.793493Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
Version: 1.0.0-beta.6. Found with `POST /runs/preflight` for a new hub Run on a branch where 30 of 34 stories are finished.

**Observed**

- One finished story's file carries `status: done` on its second line, but the frontmatter is not valid YAML further down: an agent wrote an unquoted `: ` inside a `deferred[].evidence` value ("mapping values are not allowed here").
- Preflight shows that file as `unknown` in the `existing story files` line (status `warn`, `fix: null`), in a list of 30 that otherwise say `done`.
- The plan does not skip it: all 7 rows of that story are `planned`, so it would be rebuilt by three agent sessions. `start_allowed` is true.
- The Run that wrote the file finished the story normally (its markers are read, not this file), so nothing flagged it at the time.

**Cause (code read at v1.0.0-beta.6)**: `templates/lists.py::_states_done` returns false when the frontmatter does not load, the same answer as "not done".

**Expected (for discussion)**

- A story file that exists and whose frontmatter cannot be parsed is a preflight `fail` (or needs consent) naming the file, line and column, rather than a silent re-run of finished work.
- The writing side: the story's review or commit-story row could check that the file it leaves parses, so this is caught when it is cheap.

Related: #3, #4 (this is what an operator meets when continuing after a fatal baseline).
```

## Comments

### Comment by BeckyM-ai (COLLABORATOR), 2026-12-25T21:24:29Z

```text
Triage 2026-12-25, against main 33983a0e.

**State:** still open. `_states_done` returns False when the frontmatter does not load (`application/templates/lists.py:174-182`), so `story_done` plans the story as not done.
**Impact:** a finished story is rebuilt by three agent sessions, silently: money spent, and churn on code already merged. It happens whenever an agent writes invalid YAML into a story file.
**Scope for a Run:** a plan refusal naming the file and the line, like the existing refusal for two matching files (`lists.py:161-163`). A check on the writer's side is a separate improvement.
**Type / priority:** defect, P2. Ready for `issue-bugfix` (unit test on `story_done` with a fake reader).
```
