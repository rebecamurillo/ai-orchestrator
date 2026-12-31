---
number: 108
title: "git.worktree, git.sync, git.push and git.merge do not say timed out when git exceeds its limit"
state: "open"
labels: ["issue-bugfix", "P3"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/108"
created_at: "2026-12-25T21:26:00Z"
updated_at: "2026-12-25T21:26:00Z"
fetched_at: "2026-12-31T20:57:43.480260Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
Split from #50, part (a). Triage 2026-12-25, main 33983a0e.

#52 made `git.submodule` report a git command that exceeded its limit as a timeout (`application/steps/git_submodule.py:112-113`). The other git kinds, `git.worktree`, `git.sync`, `git.push` and `git.merge`, still report the same event with their generic reason, so a stalled transfer reads like a wrong configuration or a diverged branch.

**Expected:** each of the four kinds names the timeout in its stop reason and step log, as `git.submodule` does.

**Scope:** the reason text only. The park kind, an automatic retry and a configurable limit stay in #50.

Defect in the reported reason, P3. Unit tests with the git fake can reproduce it per kind.
```

## Comments

(no comments)
