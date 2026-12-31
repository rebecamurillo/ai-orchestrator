---
status: in-progress
---

## Auto Run Result

Status: done

Each `except GitError` handler in `git.worktree`, `git.sync`, `git.push` and `git.merge` now reads
`error.timeout_seconds` (the port's field, as `git.submodule` already does) and parks with a
`… timed out after {seconds} s` sentence when it is set; a non-timeout `GitError` keeps its
current sentence. Park kinds, `output_ref`, the push `retry.max` loop and `_catch_up` are unchanged.

Files changed:
- backend-api/src/orchestrator/application/steps/git_worktree.py — `BASE_CLONE_TIMED_OUT`, `WORKTREE_OPEN_TIMED_OUT`, `_reason`; `_git_failed` takes the error
- backend-api/src/orchestrator/application/steps/git_sync.py — `TIMED_OUT`, `sync_failed(error)`
- backend-api/src/orchestrator/application/steps/git_push.py — `PUSH_TIMED_OUT`, `SYNC_TIMED_OUT`, `_push_failed`; retry-signal sync uses `git_sync.sync_failed`
- backend-api/src/orchestrator/application/steps/git_merge.py — `TIMED_OUT`; `_conflict` takes `timeout_seconds`

No existing test changed; no repro file changed. ANALYSIS.md says `e2e: no`, so no e2e case added.

Commands:
- `sh _bmad-output/issues/108/repro.sh` — 9 passed
- `make lint` — exit 0 (after fixing a PLR0911 and two E501 the first draft raised)
- `make test` — exit 0: backend 16283 passed, 2 skipped, domain+application coverage 100 %; web-client 4068 passed; dashboard 929 passed

## Verify Failure

Command: sha=$(git log --reverse --format=%H --fixed-strings --grep='test: reproduce issue #108 (orchestrator)' 'origin/main..HEAD' | head -n 1); test -n "$sha" || { echo "green: this Run made no commit 'test: reproduce issue #108 (orchestrator)' to compare with" >&2; exit 1; }; for p in '_bmad-output/issues/108/repro.sh' '_bmad-output/issues/108/repro-files.txt'; do git --literal-pathspecs diff --quiet "$sha" -- "$p" || { echo "green: $p changed since the reproduction commit $sha; restore it and fix the code instead" >&2; exit 1; }; done; list=$(git show "$sha:_bmad-output/issues/108/repro-files.txt") || { echo "green: the reproduction commit $sha holds no repro-files.txt" >&2; exit 1; }; printf '%s\n' "$list" | while IFS= read -r p; do [ -z "$p" ] && continue; git cat-file -e "$sha:$p" 2>/dev/null || { echo "green: $p, listed in repro-files.txt, is not in the reproduction commit $sha" >&2; exit 1; }; git --literal-pathspecs diff --quiet "$sha" -- "$p" || { echo "green: $p changed since the reproduction commit $sha; restore it and fix the code instead" >&2; exit 1; }; done || exit 1; sh '_bmad-output/issues/108/repro.sh'
Exit code: not recorded

.........                                                                [100%]
9 passed in 0.15s
