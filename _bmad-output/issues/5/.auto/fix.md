---
status: done
---

## Auto Run Result

Status: done

Root cause confirmed as ANALYSIS.md names it (`application/steps/git_worktree.py`, `_open_worktree`): an attach row never brought a reused worktree, or a fresh checkout of an existing branch, to `origin/{branch}`.

Fix: after `_open_worktree` succeeds on the `mode: attach` path, and only when the row did not create the branch, a new helper `_catch_up` calls `Git.sync(worktree, branch)`. A `GitError` (diverged branch) parks `error` + `Park(kind="push_rejected", reason=DIVERGED)` with git's output in `output_ref`, the same shape as `git.sync`. The `done` reason is unchanged (`REUSED` / `None`). There is no adapter or port change, and no existing test was changed.

Files changed:
- `backend-api/src/orchestrator/application/steps/git_worktree.py`: `_catch_up` helper, its call in `_worktree`, an import of `DIVERGED` from `git_sync`, and one docstring sentence on the attach catch-up.
- `backend-api/tests/e2e/test_attach_catch_up.py` (new, e2e regression): two attach Runs on one branch of a fresh bare origin, with a commit pushed from outside between them. The second Run's checkout is `reused worktree`, and its `shell` row must see the pushed file.

Commands:
- `sh _bmad-output/issues/5/repro.sh`: 5 passed.
- `make lint`: exit 0 (ruff, ruff format, mypy, import-linter 5 kept / 0 broken, env contract, test pairs, web-client and dashboard checks).
- `make test`: exit 0. Backend: 16245 passed, 2 skipped, 100 % domain/application coverage. web-client vitest: 4068 passed. dashboard vitest: 929 passed.
- e2e regression case on the disposable `aio-e2e` stack (not `make e2e` as written, see the two notes below): passes with the fix (1 passed). Run against the same stack with the original `git_worktree.py` copied into the container, it fails: `read` row `error`, Run `needs_you`. The stack was torn down afterwards with `down -v`. It was the only stack running, and I had started it.
  - Note 1: on this machine the image build copies the host's `backend-api/.venv` into the image, because the root `.dockerignore` entry `.venv` matches only at the root. The container's `alembic` then cannot start (exit 127). I moved the host venv aside for the build only, then restored it. This predates the change and is left unfixed.
  - Note 2: `/work` exists on this host, so `Fixtures.make` writes origins host-side, where the container cannot see them. I ran the e2e module inside the backend container (pytest added to that disposable container only), so it saw the real work volume. The full `make e2e-api` suite was not run.
