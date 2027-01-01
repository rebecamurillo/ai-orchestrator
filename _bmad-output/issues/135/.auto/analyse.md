---
status: done
---

## Auto Run Result

Status: done

Analysis written to _bmad-output/issues/135/ANALYSIS.md (e2e: no). Defect confirmed on origin/main a86477010; root causes at infrastructure/git/worktrees.py:99-102 and catch_up.py:46-48 (ls-remote via _attempt) and the single-reason mappings in git_sync.py:96-100, git_push.py:174-177, git_merge.py:114-119, git_worktree.py:191-197/245-249, worktrees.py:395-399.
