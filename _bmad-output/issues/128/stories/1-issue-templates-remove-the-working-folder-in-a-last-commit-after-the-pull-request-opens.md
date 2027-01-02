---
status: done
review_tier: M
followup_review_recommended: false
baseline_revision: 1f1faadcc60da0df1319edd2a2aa0d0fe243d07d
size: M
story: 1
date: 2027-01-02
context:
  - AGENTS.md
  - backend-api/AGENTS.md
  - _bmad-output/issues/128/SPEC.md
  - _bmad-output/issues/128/REQUIREMENTS.md
  - templates/issue-bugfix.yaml
  - templates/issue-improvement.yaml
  - guide/workflows/issues.md
  - backend-api/src/orchestrator/application/steps/git_commit.py
  - backend-api/src/orchestrator/application/steps/git_push.py
  - backend-api/src/orchestrator/application/steps/pr_open.py
  - backend-api/src/orchestrator/application/steps/pr_merge.py
  - backend-api/src/orchestrator/application/steps/shell.py
  - backend-api/src/orchestrator/application/steps/registry.py
  - backend-api/src/orchestrator/infrastructure/git/worktrees.py
  - backend-api/tests/unit/step_fixtures.py
  - backend-api/tests/unit/fakes/github.py
  - backend-api/tests/unit/fakes/run_status.py
  - backend-api/tests/unit/fakes/clock.py
  - backend-api/tests/unit/test_subprocess_git_worktrees.py
  - backend-api/tests/unit/application/templates/test_github_kinds.py
  - backend-api/tests/e2e/test_attach_catch_up.py
---
# Issue templates remove the working folder in a last commit after the pull request opens

<intent-contract>
## Intent
**Issue templates remove the working folder in a last commit after the pull request opens**

Both shipped issue templates (templates/issue-bugfix.yaml, templates/issue-improvement.yaml)
carry three new rows between `pr` and `merge` — `remove-folder` (run: rm -rf -- '{{issue_folder}}'),
`commit-removal` (git.commit, message "chore: remove the working folder of issue #{{issue}} (orchestrator)")
and `push-removal` (git.push of {{branch}}, retry {max: 1, sync_first: true}) — with no
other change to either file and no new input, so the pull request's final head has no
issue_folder while its earlier commits still do (R-1, R-3, R-4, reviewed on the diff).
No engine module changes. New tests pass: a deletion-only git.commit makes a commit over
the real git adapter (AC-1); over a test-owned fixture template driven through the real
executors with a file:// origin and the shared GitHub fake, the second push after pr.open
lands the new head (AC-2), pr.merge merges at the removal commit and parks push_rejected
with the existing reason when GitHub still reports the first push (AC-3), the pull
request body is PR.md and the removal runs after pr.open (AC-5), the commit before pr.open
holds the folder (AC-6), and manual mode ends with the pushed head free of the folder and
no merge call (AC-7); an e2e module with its own inline template shows, on the disposable
stack's origin, a branch head without the folder, the fixed removal message and a parent
that holds it (AC-4); a test-owned template with the three rows validates and plans with
no new input while the shipped-template smoke invariants stay green unchanged (AC-8).
guide/workflows/issues.md no longer says the folder is "committed with the change" and
states that it is removed in the fix branch's last commit before the merge (AC-9).
make lint, make test and make e2e pass.

Done means: a Run of either shipped issue template pushes, after `pr` has read `PR.md`, one
last commit that deletes `issue_folder`, so the pull request's head tree — and the base
branch's tree after the merge — holds no working folder, while the branch's earlier commits
still do. The engine already accepts the three moves (deletion-only commit, second push,
merge at the new head); the new tests prove it, and no file under `backend-api/src/` changes
unless one of them fails, in which case the module the failing test names is fixed in the
smallest way with no new input (SPEC R-6). The guide page states the new behaviour.

## Acceptance criteria
- AC1: Given a real-git worktree (bare `file://` origin under `tmp_path`) whose HEAD tracks
  `notes/` and has no other change, When the `shell` executor runs `rm -rf -- 'notes'` and
  `GitCommitExecutor` runs over `SubprocessGit`, Then the row ends `done` with `output_ref`
  equal to the new HEAD sha (reason not `no changes`), `git ls-tree -r --name-only HEAD` lists
  no `notes/` path and `HEAD~1` lists them.
- AC2: Given a test-owned fixture template `git.worktree` → write `notes/PR.md`,
  `notes/issue.md` → `git.commit` → `git.push` → `pr.open` → `run: rm -rf -- 'notes'` →
  `git.commit` (fixed removal message) → `git.push` (`retry: {max: 1, sync_first: true}`) →
  `pr.merge`, planned and driven through the real executors with `FakeGitHub`, When the second
  `git.push` runs, Then it ends `done` and the bare origin's branch sha equals the worktree's
  HEAD (the removal commit), whose parent is the first push's sha.
- AC3: Given the AC2 driver with `mode: auto`, When the fake's pull request head is set to the
  removal sha with green checks and `pr.merge` runs, Then it ends `done`, `merge_pull` is called
  once with `sha=` the removal sha and every row ended `done`; and When the fake's head is left
  at the first push's sha, Then `merge` parks `push_rejected` with exactly
  `NOT_OURS.format(theirs=<first sha>, ours=<removal sha>)` and no `merge_pull` call is made.
- AC4: Given the disposable e2e stack and an inline template posted under a unique name
  (`git.worktree` attach on a unique branch → write `notes/PR.md`, `notes/issue.md` →
  `git.commit` → `git.push` → `run: rm -rf -- 'notes'` → `git.commit` with
  `chore: remove the working folder of issue #7 (orchestrator)` → `git.push`), When the Run
  ends `done`, Then on the bare origin (read with `in_stack`) the branch's tree has no `notes/`
  path, `git log -1 --format=%s <branch>` is the fixed message, and `<branch>~1`'s tree lists
  both files.
- AC5: Given the AC2 driver, When `pr.open` runs, Then `FakeGitHub.bodies[<n>]` equals the
  title and body `pr.open` derives from `notes/PR.md` as written (compared through
  `pr_open.full_body` over the file text read before the removal), and the recorded order has
  `pr` ending `done` before `remove-folder` starts.
- AC6: Given the AC2 driver, When the commit row before `pr.open` has run, Then
  `git ls-tree -r --name-only <that commit's sha>` lists `notes/PR.md` and `notes/issue.md`.
- AC7: Given the AC2 driver with `mode: manual`, When the rows end, Then `merge` ends `done`
  with reason `merge left to a person`, `github.called("merge_pull") == []`, and the bare
  origin's branch head tree has no `notes/` path.
- AC8: Given a test-owned template with the issue templates' input shape and the three rows of
  SPEC decision 2, When it is validated and planned with
  `plan_fixtures.inputs(values={branch, issue, issue_folder})` and no other value, Then
  validation has no error and nothing unvalidated, `commit-removal`'s message plans as
  `chore: remove the working folder of issue #<n> (orchestrator)` and `remove-folder`'s command
  has the folder substituted; and Given the two edited shipped templates, When `make test`
  runs, Then `tests/unit/application/templates/test_shipped_smoke.py` passes unchanged.
- AC9: Given `guide/workflows/issues.md`, When a reviewer reads it, Then the `issue_folder`
  row no longer says "committed with the change" and states that the folder is committed on
  the fix branch and removed in that branch's last commit, after the pull request opens and
  before the merge, so the base branch's tree never holds it, while earlier commits still hold
  it when `merge_method` is `merge` or `rebase`; and `make lint` (guide page check) passes.
</intent-contract>

## Code Map
- `templates/issue-bugfix.yaml:555` — `pr` row (`:555-563`), then the `merge` comment block
  (`:565`). Insert the three rows of SPEC decision 2 (with its two-line comment) between them,
  exact text, two-space indent before `-`. Nothing else in the file changes.
- `templates/issue-improvement.yaml:723` — `pr` row (`:723-730`), then the `merge` comment block
  (`:732`). Same three rows, identical text. Nothing else changes.
- `guide/workflows/issues.md:58` — `issue_folder` row says "committed with the change"; replace
  with SPEC decision 6's text. `:12-20` and the `issue-improvement` run-down below it: end each
  run-down "…the push, the pull request, the removal of the working folder, the merge".
  `:111-125` stops table: add after the `pr` row a `remove-folder` row (`verify_failed` · the
  folder could not be deleted, the step log holds the command's output · fix it in the
  worktree, then `retry`) and a `commit-removal`, `push-removal` row (`protected_path`,
  `misconfigured`, `push_rejected` · the same stops as the other commit and push rows · as for
  `push` above; `continue` with the files you accept for `protected_path`). `:101-104` manual
  section: add "The open pull request already shows the branch without the working folder."
  Product copy states facts (NFR-8). The `shell` executor parks a failed command
  `verify_failed` (`application/steps/shell.py:135`), as the row text says.
- `backend-api/tests/unit/test_issue_folder_removal_commit.py` — new (AC1). Build the origin /
  base / worktree the way `test_subprocess_git_worktrees.py:34-95` does (copy the small
  helpers; do not import test modules across files unless that file already exports them).
  Drive `ShellExecutor` (`shell.py:64`) with `RealProcessRunner`
  (`infrastructure/process/runner.py:100`) and `GitCommitExecutor` (`git_commit.py:105`) with
  `SubprocessGit`, contexts from `a_row`/`a_context`/`an_environment`/`a_worktree`/`without`
  (`tests/unit/step_fixtures.py:44-131`).
- `backend-api/tests/unit/test_issue_folder_removal_rows.py` — new (AC2, AC3, AC5, AC6, AC7).
  Owns the fixture template text; validates and plans it with `plan_fixtures` as
  `tests/unit/application/templates/test_github_kinds.py:118-135` does; drives the planned rows
  after `checkout` in plan order through `executor_for(row.kind)` (`registry.py:67`) with
  `SubprocessGit` on a real worktree (`a_worktree(created_branch=True)`),
  `RealProcessRunner`, `FsWorkspace` (`infrastructure/workspace/fs.py:28`) rooted at the
  worktree, `FakeGitHub` (`fakes/github.py`: `create_pull` answers head `"a" * 40`;
  `pull_requests` is a public list the test rewrites to the real head after `push-removal`;
  `bodies`, `called`), `FakeRunStatus` answering `running`, `FakeClock`, `work_dir` under
  `tmp_path`, `an_environment(repository_url="https://github.com/acme/widgets.git",
  default_branch="main")`. Records each row's result and order; stops at the first non-`done`.
  `pr.merge` mode comes from a template input. Shared fakes only — no new double.
- `backend-api/tests/unit/application/templates/test_issue_folder_removal_plan.py` — new (AC8).
  Test-owned template text; `check(...)` + `plan_run` with `plan_fixtures` as in
  `test_github_kinds.py:118-135`. Reads no shipped file.
- `backend-api/tests/e2e/test_issue_folder_removal.py` — new (AC4). Inline template posted
  under a unique name; Run driven and origin read with `in_stack` as in
  `tests/e2e/test_attach_catch_up.py:43-117` and `tests/e2e/test_initiatives.py:171`. No file
  added under `tests/e2e/templates/`.
- `backend-api/src/**` — no change expected (SPEC decision 1). Only if a new test fails on the
  engine: fix the module it names, smallest change, no new input or setting, and pair it with
  its existing test module.

## Tasks
- [x] 1. `backend-api/tests/unit/test_issue_folder_removal_commit.py` — write AC1 test; run it (it
   is expected to pass against the unchanged engine; a failure is an engine defect, fixed in
   the named module).
- [x] 2. `backend-api/tests/unit/test_issue_folder_removal_rows.py` — write the driver and the AC2,
   AC3 (two tests), AC5, AC6, AC7 tests; same rule on failure.
- [x] 3. `backend-api/tests/unit/application/templates/test_issue_folder_removal_plan.py` — write the
   AC8 test over a test-owned template.
- [x] 4. `backend-api/tests/e2e/test_issue_folder_removal.py` — write the AC4 module.
- [x] 5. `templates/issue-bugfix.yaml` — insert the three rows (SPEC decision 2) between `pr` and
   the `merge` comment.
- [x] 6. `templates/issue-improvement.yaml` — insert the identical three rows at the same place.
- [x] 7. `guide/workflows/issues.md` — apply SPEC decision 6 (row `:58`, both run-downs, stops
   table, manual section).
- [x] 8. Run the Verification commands.

## Verification
- `cd backend-api && uv run pytest tests/unit/test_issue_folder_removal_commit.py tests/unit/test_issue_folder_removal_rows.py tests/unit/application/templates/test_issue_folder_removal_plan.py -q` — must pass
- `cd backend-api && uv run pytest tests/unit/application/templates/test_shipped_smoke.py -q` — must pass unchanged
- `make lint` — must pass (includes guide page check and test pairs)
- `make test` — must pass (coverage thresholds unchanged)
- `make e2e` — must pass (runs the new AC4 module in the disposable `aio-e2e` stack)

## Review focus
- The two template diffs: exactly the three rows of SPEC decision 2, identical in both files,
  between `pr` and `merge`, message text exact, nothing else changed (R-1, R-3, R-4 are
  verified here, not by a test — hard rule 6).
- The rows driver in `test_issue_folder_removal_rows.py`: that it uses real `SubprocessGit` on a
  `file://` origin and shared fakes only, that the AC3 negative case really leaves the fake head
  at the first push's sha, and that no test reads a shipped template.
- Any file under `backend-api/src/` in the diff: it must be justified by a failing new test.
- size: M because 3 non-test files with no engine change, but four new test modules including
  an integration driver and an e2e module; not L (no migration, contract, status machine, or
  engine change planned).

## Do not touch
- `_bmad-output/issues/128/SPEC.md`, `REQUIREMENTS.md`, `stories.yaml`, `issue.md`, any
  `AGENTS.md` (hard rule 1).
- Every existing test file, in particular `tests/unit/application/templates/test_shipped_smoke.py`,
  `tests/unit/test_env_template_names.py`, `tests/unit/test_e2e_fixture_templates.py` (its
  `CHAIN`), `tests/unit/test_git_commit_executor.py`, `tests/unit/test_git_push_executor.py`,
  `tests/unit/application/steps/test_pr_merge.py`, `tests/unit/test_subprocess_git_worktrees.py`
  — none is contradicted by this story; all stay green unchanged.
- `tests/e2e/templates/` — AC4's template is inline in its module.
- `templates/README.md`, every other `templates/*.yaml`, `contracts/openapi.json`,
  `.env.example`, `DBOS_APPLICATION_VERSION` — no change.
- `inputs:` blocks and every row before `pr` and from `merge` on in both issue templates.
- Test-impact search: backend unit + e2e (`backend-api/tests/unit`, `backend-api/tests/e2e`,
  pytest; incl. skip/xfail), web-client (`web-client/tests`, `web-client/src`, vitest and
  playwright incl. fixme/skip), dashboard (`dashboard/`), `deploy-tests/`, `scripts/` for
  `committed with the change`, `remove-folder`, `commit-removal`, `push-removal`,
  `remove the working folder`, `issue-bugfix`, `issue-improvement`, `workflows/issues`; hits
  only as label or menu names (`test_env_template_names.py:38-43`, `test_issue_read.py`,
  `infrastructure/test_github_rest.py`) — none found contradicted.

## Auto Run Result
Files changed:
- backend-api/tests/unit/test_issue_folder_removal_commit.py (new, AC1)
- backend-api/tests/unit/test_issue_folder_removal_rows.py (new, AC2, AC3 ×2, AC5, AC6, AC7, plus a registry check)
- backend-api/tests/unit/application/templates/test_issue_folder_removal_plan.py (new, AC8)
- backend-api/tests/e2e/test_issue_folder_removal.py (new, AC4; inline template)
- templates/issue-bugfix.yaml (three rows of SPEC decision 2 between `pr` and `merge`)
- templates/issue-improvement.yaml (the identical three rows at the same place)
- guide/workflows/issues.md (SPEC decision 6: `issue_folder` row, both run-downs, two stops rows, manual sentence)

No file under backend-api/src/ changed: every new test passed against the unchanged engine
(SPEC decision 1). No existing test was edited (no `Replaced:` entry).

Verification:
- `cd backend-api && uv run pytest tests/unit/test_issue_folder_removal_commit.py tests/unit/test_issue_folder_removal_rows.py tests/unit/application/templates/test_issue_folder_removal_plan.py -q` — passed (9 tests)
- `cd backend-api && uv run pytest tests/unit/application/templates/test_shipped_smoke.py -q` — passed, unchanged
- `make lint` — passed
- `make test` — passed (backend 16619 passed, 2 skipped; web-client 4083; dashboard 929; coverage thresholds held)
- `make e2e` — passed (604 passed). The first run failed in three pre-existing modules
  (`test_attach_catch_up`, `test_clone_check` ×2) at clone-check: in this session's topology
  `Fixtures.make` writes the bare repository on the local `/work/e2e-fixtures`, which the aio-e2e
  backend container does not see. It passed once that directory was made read-only for the run
  (mode restored afterwards), so `Fixtures` took its `docker compose exec` route. No file was
  changed for that.

### Review (stage 3)
Files patched: none.
Verification re-run by the reviewer: the three new unit modules and
`tests/unit/application/templates/test_shipped_smoke.py` → 20 passed. No patch was made, so
`make lint`, `make test` and `make e2e` stand on the implementer's green run.
Residual risks:
- `remove-folder` runs `rm -rf -- '{{issue_folder}}'` in the worktree with the Operator's
  input as given (SPEC decision 2's exact text): a value such as `.` or one with `..` or a
  single quote would delete or break outside the folder. The input comes from the login
  holder only, and no agent can set it; not a finding for this story.
- The AC3 negative case rests on `FakeGitHub.create_pull` answering head `"a" * 40`; the test
  asserts that precondition explicitly.
- The two `make e2e` clone-check failures the implementer met came from this session's fixture
  directory topology, not from this change.

## Review Triage Log

### 2027-01-02 — Review pass (tier M, spec said M)
- patch: 0 (high 0, medium 0, low 0)   - bad_spec: 0   - intent_gap: 0
- defer: 0   - reject: 0
- addressed_findings:
  - none
