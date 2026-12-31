---
status: done
---

## Auto Run Result

Status: done

The fix follows ANALYSIS.md: one pure porcelain v1 parser (`rules/porcelain.py::entry`) unquotes C-quoted paths: `\" \\ \a \b \t \n \v \f \r`, plus `\ooo` bytes decoded as UTF-8 with surrogateescape. It looks for the rename arrow outside quotes only. Every application-side reader of `Git.status` output now goes through it: `protected_paths.uncommitted`, `untracked` and `_two_ends`, `git_commit._changed` (same `old -> new` output shape) and `merge_conflict.unmerged_paths`. The misleading `core.quotePath` comment in the adapter is corrected; the command is unchanged. No existing test was changed. The repro files are identical to commit 339b389c.

Files changed (relative to "test: reproduce issue #130 (orchestrator)"):
- backend-api/src/orchestrator/application/rules/porcelain.py (new)
- backend-api/src/orchestrator/application/rules/protected_paths.py
- backend-api/src/orchestrator/application/rules/merge_conflict.py
- backend-api/src/orchestrator/application/steps/git_commit.py
- backend-api/src/orchestrator/infrastructure/git/worktrees.py (comment only)
- backend-api/tests/unit/application/rules/test_porcelain.py (new, the module's test pair)
- backend-api/tests/e2e/test_quoted_anchor_path.py (new e2e regression case, fixture template pair, modelled on test_accept_scope.py)

Commands:
- `sh _bmad-output/issues/130/repro.sh`: 15 passed.
- `make lint`: exit 0.
- `make test`: exit 0. Backend 16398 passed, 2 skipped; web-client 4068 passed; dashboard 929 passed. porcelain.py, protected_paths.py, merge_conflict.py and git_commit.py are at 100% branch coverage.
- `make e2e`: exit 2. No test ran: the disposable aio-e2e backend-api container exited 127 (command not found) during start-up, before e2e-api. This is an image or environment issue in this sandbox, not caused by the change. Before running it I checked that no aio-e2e stack was up.
- `uv run pytest --collect-only tests/e2e/test_quoted_anchor_path.py`: 1 test collected.
