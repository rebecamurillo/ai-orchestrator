---
title: Issue templates remove issue_folder in a last commit after the pull request opens
capabilities: [R-1, R-2, R-3, R-4, R-5, R-6, R-7, R-8]
status: final
companions:
  - REQUIREMENTS.md
---

# Issue templates remove `issue_folder` in a last commit after the pull request opens

## Context

What exists today (line numbers on `52ff7860d`):

- Both shipped issue templates take `issue_folder` as a `path` input and write every working
  file into it: `templates/issue-bugfix.yaml:34` (inputs block starts at `:27`),
  `templates/issue-improvement.yaml:41`. The improvement template explains why it is not
  named `spec_folder` at `templates/issue-improvement.yaml:28-30`. Neither declares a
  `spec_folder` input, so `RunEnvironment.spec_folder` is `None` for these Runs
  (`backend-api/src/orchestrator/infrastructure/db/environment.py:78,88`).
- Their last rows are `push` → `pr` → `merge` → `metrics`:
  `templates/issue-bugfix.yaml:548-587` (`push` `:548`, `pr` `:555`, `merge` `:571`,
  `metrics` `:583`); `templates/issue-improvement.yaml:716-753` (`push` `:716`, `pr` `:723`,
  `merge` `:739`, `metrics` `:751`). `pr` reads `body_file: "{{issue_folder}}/PR.md"`
  (`issue-bugfix.yaml:561`, `issue-improvement.yaml:729`). The existing `push` rows declare
  `retry: { max: 1, sync_first: true }` (`issue-bugfix.yaml:552`, `issue-improvement.yaml:720`).
- Earlier `git.commit` rows: `commit-repro` `issue-bugfix.yaml:281`, `commit` `:521`,
  `commit-gate` `:541`; `commit-spec` `issue-improvement.yaml:363`, `commit` `:566`,
  `commit-e2e` `:627`, `commit-notes` `:709`. Step ids already used in both files are listed
  by `grep -n '^  - id:'`; none is `remove-folder`, `commit-removal` or `push-removal`.
- `git.commit` (`backend-api/src/orchestrator/application/steps/git_commit.py`):
  `_commit` (`:112-148`) stages the spec folder when there is one (`:121-122`), then
  everything (`git.stage(worktree)`, `:123`), reads `git.status(…, ignore_submodules=True)`
  (`:124`), answers `done · no changes` when the porcelain lists nothing (`:127-129`), runs the
  protected-path check over the staged paths (`:130-142`), then commits (`:144`).
  `_changed` (`:206-210`) reads every porcelain line through `porcelain.entry`
  (`application/rules/porcelain.py:52-70`), which returns the path of a `D ` line like any
  other.
- The real adapter (`backend-api/src/orchestrator/infrastructure/git/worktrees.py`):
  `stage` is `git add -A` (`:254-274`), which stages deletions; `status` is
  `git status --porcelain --untracked-files=all` (`:240-252`), which prints `D  path` for a
  staged deletion; `commit` (`:276-290`) commits what is staged and answers `rev-parse HEAD`;
  `push` (`:347-359`) is `git push [--set-upstream] origin -- {branch}`, never forced.
- `git.push` (`application/steps/git_push.py:114-148`) refuses only the default branch
  (`:126-127`); it passes `--set-upstream` whenever the recorded worktree has
  `created_branch` (`:122-123`, `:163`), which a second push of the same branch repeats
  harmlessly; a declared `retry` syncs and pushes again (`:151-176`).
- `pr.open` (`application/steps/pr_open.py`) reads `body_file` through the `Workspace` port
  (`:112-126`) and opens or updates the one pull request `branch → base` (`:133-152`).
- `pr.merge` (`application/steps/pr_merge.py`): `mode: manual` ends `done · merge left to a
  person` (`:101-103`); otherwise it reads `git.head_sha(cwd)` (`:111`) and `_find`
  (`:124-150`) parks `push_rejected` with `NOT_OURS` (`:61`, `:136-138`) when the open pull
  request's head is not that sha; it then waits for that head's checks and merges at it
  (`:230-260`).
- The protected-path rule (`application/rules/protected_paths.py`): anchors are the
  `spec_folders`' `SPEC.md`/`stories.yaml`, the initiative folder's `epics.yaml` and the
  frozen test files (`build`, `:70-91`), plus every `AGENTS.md` by basename (`check`,
  `:148-164`). A deletion of a path in that set is a hit; a deletion of anything else is not.
- The guide page says the folder is "committed with the change"
  (`guide/workflows/issues.md:58`); its stops table is `guide/workflows/issues.md:107-124`.
- Test infrastructure this change reuses: real-git unit tests against a bare `file://` origin
  under `tmp_path` (`backend-api/tests/unit/test_subprocess_git_worktrees.py:34-95`); the
  shared fakes `FakeGitHub` (`tests/unit/fakes/github.py:40`, `create_pull` answers head
  `"a" * 40`, `pull_requests` is a public list a test may rewrite), `FakeRunStatus`,
  `FakeClock`, `FakeStepLog`; the context builders `a_row`, `a_context`, `an_environment`,
  `a_worktree`, `without` (`tests/unit/step_fixtures.py:44-131`); the adapters
  `SubprocessGit`, `RealProcessRunner` (`infrastructure/process/runner.py:100`) and
  `FsWorkspace` (`infrastructure/workspace/fs.py:28`), each already used by unit tests; an
  e2e module that posts its own inline template and reads the bare origin through
  `in_stack` (`tests/e2e/test_attach_catch_up.py:43-117`, `tests/e2e/test_initiatives.py:171`).

Finding of the investigation: **the engine already accepts the three moves R-6 names** — a
deletion-only `git.commit` is staged by `add -A`, listed by porcelain as `D`, and committed;
a second `git.push` of the branch is an ordinary fast-forward push; `pr.merge` compares the
pull request's head with the worktree's HEAD, which after the second push is the removal
commit. So this change edits no engine module. R-6's "if any of these is refused" clause is
discharged by the tests below; if one of them fails when written, the defect is in the engine
and is fixed in the module the failing test names, in the smallest way, with no new input.

## Rules that bind this change

From `AGENTS.md` (root):

- Hard rule 1: "Anchors — `SPEC.md`, `stories.yaml`, `epics.yaml`, any `AGENTS.md` — are
  read-only for agents; only the Operator changes them." and "Existing test files are
  protected, not immutable. Adding new test files is always free."
- Hard rule 6: "**No test, unit or e2e, may pin shipped template content** (step ids,
  ordering, counts, graph shapes, YAML text of `templates/*.yaml`): shipped templates are
  exemplars that evolve freely, and a test that would fail on a template edit is testing the
  wrong thing — cover template behaviour on fixture copies the test owns (Operator ruling,
  2026-09-10; the 2026-09-15 e2e revision is what it costs to violate this)."
- Hard rule 6: "Unit tests use the shared fakes in `tests/unit/fakes/`; do not create new
  doubles for a port that already has one."
- Hard rule 7: "**No silent retry.** A failed command is reported with its output. The only
  automatic retries in this system are the ones a template declares, and each is bounded:
  `retry: {max, prompt}` on an agent step, and `retry: {max, sync_first: true}` on a
  `git.push` step, which syncs the branch and pushes again, each try written to the step log."
- Hard rule 5: "a harness process never receives `GITHUB_TOKEN`."
- Hard rule 8: "**Configuration is the environment** (AD-20): a new setting is added to the
  typed settings module and to `.env.example` in the same change" — this change adds none.
- Infrastructure: "`DBOS_APPLICATION_VERSION` is pinned — bump it only when the walker's step
  sequence changes." — template rows are data, not the walker's step sequence; no bump.
- Quality: "Every source module has a test module naming it or `make lint` fails (test
  pairs)." — no source module is added.
- Conventions: "**Comments earn their place** … never narrates the change that introduced it".
- Conventions: "Conventional commits; the orchestrator's own commits read `story {id}:
  {title} (orchestrator)`."
- Conventions: "Product copy states facts and mechanisms; it never congratulates or
  apologises (PRD NFR-8)." — applies to the guide text.

From `backend-api/AGENTS.md`:

- "**Step kinds** (AD-9): adding a kind = one module in `application/steps/` … No `if kind ==
  ...` anywhere else." — no kind is added; the three rows use `shell`, `git.commit`,
  `git.push`.
- "uv run pytest tests/unit -q                       # TDD loop (no Postgres, no network)"
  — the new unit tests use a `file://` origin and `FakeGitHub`, no network.

From `_bmad-output/architecture/ARCHITECTURE-SPINE.md`:

- AD-9 (`:183`): "Bounded automatic re-execution exists only as `retry {max, prompt}` … and
  `on_fail.redispatch {max}` … `blocked`, budget, timeout, protected-path, merge-conflict,
  internal and configuration failures are never re-executed automatically."
- AD-14 amendment (`:266`): "`pr.merge` merges it into its base once every check on its head
  is green, at the head sha it checked, and only when that head is the worktree's HEAD (the
  commit this Run pushed), then deletes the head branch." and "`pr.open` opens the pull request
  `branch → base`, or updates the open one, so a retry never opens a second".
- AD-14 (`:264`): "`git.push` sets `pushed` on the matching entry and refuses `branch ==
  repository.default_branch`" and "a harness or `shell` row never receives `GITHUB_TOKEN`".
- AD-17 (`:308`): "Protected paths per Run: `{spec_folder}/SPEC.md`,
  `{spec_folder}/stories.yaml`, `{initiative_folder}/epics.yaml`, every `AGENTS.md` (creating
  one is a hit), and every file matching `repository.test_globs` … that existed at the
  **story frame's first attempt** … modifications and deletions of the frozen set are hits."
  and "in the `git.commit` executor over the union of the frame's agent ranges plus the
  uncommitted tree."
- AD-17 amendment (issue #120, `:316`): "The rule holds for every `agent` and `git.commit`
  row, inside a loop or outside one. A row outside a loop has no frame: its anchors are the
  Run's."
- AD-18 (`:328`): "Backend unit tests use only in-memory implementations of the ports, one
  fake per port in `tests/unit/fakes/`, and drive use cases directly. `tests/e2e/` hits a
  running compose stack over HTTP".
- AD-32 (`:419`): "One guide source per release; every served or generated copy is built from
  it" — the guide edit is in `guide/` only.
- Kind table (`:825`): "`shell` (`run:`) | deterministic | 30 | command in the worktree with
  the Project env"; (`:829`) "`git.commit` | deterministic | 5 | commit-guard (spec folder
  staged first), `frame_start_sha` protected-path check"; (`:830`) "`git.push` | … | refuses
  default branch; rejected push → park `push_rejected` … retry {max, sync_first} syncs and
  pushes again, each try logged (AD-37)"; (`:835`) "`pr.merge` … the pull request is found by
  head and base and its head must be the worktree's HEAD (else `push_rejected`)".

No AGENTS.md rule and no architecture decision needs amending: the change is template data
and guide prose over existing kinds.

## Design

### Decisions

1. **No engine change.** No file under `backend-api/src/` is edited (see Context's finding).
   No migration, no API change, no `contracts/openapi.json` change, no setting, no
   `DBOS_APPLICATION_VERSION` bump.
2. **Three rows, between `pr` and `merge`, in both shipped issue templates**, identical text
   in both files, inserted right after the `pr` row and before the comment block that opens
   the `merge` row:

   ```yaml
   # The working folder leaves the branch in its last commit, after `pr` has read PR.md, so
   # the merged tree never holds it; the earlier commits of the branch still do.
   - id: remove-folder
     role: deterministic
     run: "rm -rf -- '{{issue_folder}}'"
     timeout_min: 5
     gate: deterministic

   - id: commit-removal
     role: deterministic
     uses: git.commit
     with: { message: "chore: remove the working folder of issue #{{issue}} (orchestrator)" }
     gate: deterministic

   - id: push-removal
     role: deterministic
     uses: git.push
     with: { branch: "{{branch}}" }
     retry: { max: 1, sync_first: true }
     gate: deterministic
   ```

   (indentation as the files' other rows: two spaces before `-`). `rm -rf --` succeeds when
   the folder is already gone, so a resumed or retried Run does not fail on it. No row before
   `pr` changes; `merge` and `metrics` are unchanged; the `inputs:` blocks are unchanged.
3. **`pr` is not re-run.** GitHub moves an open pull request's head when its branch is pushed;
   `pr.merge` finds the pull request by head and base and compares its head with the worktree's
   HEAD, which is now the removal commit.
4. **A protected-path hit on the removal commit parks `protected_path` as today.** The folder
   holds no anchor in a default Run (no `spec_folder` input, no `AGENTS.md`, files created by
   the Run are not in the frozen test set); if a repository's test globs match a file that
   existed in the folder before the Run, the Operator decides through the existing `continue`.
5. **GitHub reporting the old head right after the push** parks `merge` `push_rejected`
   with the existing `NOT_OURS` reason; `retry` re-runs the row (hard rule 7: no wait added).
6. **Guide**, `guide/workflows/issues.md` only:
   - the `issue_folder` row (`:58`) becomes: "the folder the Run writes in, e.g.
     `_bmad-output/issues/123`; committed on the fix branch and removed from it in the
     branch's last commit, after the pull request is opened and before the merge, so the base
     branch's tree never holds it — the earlier commits still hold it when `merge_method` is
     `merge` or `rebase`";
   - the first paragraph's two run-downs end "…the push, the pull request, the removal of the
     working folder, the merge";
   - the stops table gains two rows after `pr`: `remove-folder` · `verify_failed` · the folder
     could not be deleted (the step log holds the command's output) · fix it in the worktree,
     then `retry`; and `commit-removal`, `push-removal` · `protected_path`, `misconfigured`,
     `push_rejected` · the same stops as the other commit and push rows · as for `push` above,
     `continue` with the files you accept for `protected_path`;
   - the `merge: manual` section adds one sentence: "The open pull request already shows the
     branch without the working folder."
   `templates/README.md` is not changed.

### Files

| file | change |
| --- | --- |
| `templates/issue-bugfix.yaml` | edit: the three rows of decision 2 after `pr` (`:555-563`), before the `merge` comment (`:565`) |
| `templates/issue-improvement.yaml` | edit: the same three rows after `pr` (`:723-730`), before the `merge` comment (`:732`) |
| `guide/workflows/issues.md` | edit: decision 6 |
| `backend-api/tests/unit/test_issue_folder_removal_commit.py` | new: AC-1 |
| `backend-api/tests/unit/test_issue_folder_removal_rows.py` | new: AC-2, AC-3, AC-5, AC-6, AC-7 |
| `backend-api/tests/unit/application/templates/test_issue_folder_removal_plan.py` | new: AC-8 |
| `backend-api/tests/e2e/test_issue_folder_removal.py` | new: AC-4 (inline template, so `tests/e2e/templates/` and its `CHAIN` pin are untouched) |

### Domain rules, as testable statements

- D-1 A `git.commit` row whose only worktree change is the deletion of a tracked folder ends
  `done` with the new commit's sha in `output_ref`; that commit's tree has none of the
  folder's paths and its parent's tree has all of them.
- D-2 A `git.push` of the Run's branch after `pr.open` ended `done`, with one new commit on
  top of the first push, ends `done`, and the origin's branch then points at the worktree's
  HEAD.
- D-3 With `mode: auto`, `pr.merge` over a pull request whose head is the worktree's HEAD
  (the removal commit) with green checks merges at that sha and ends `done`; with the pull
  request's head still at the first push's sha it parks `push_rejected` with
  `NOT_OURS.format(theirs=<first sha>, ours=<removal sha>)`.
- D-4 `pr.open` sends as body the content of `{folder}/PR.md` as the row before it wrote it
  (title line handled as today), and the deletion row runs after it, so `PR.md` exists when
  `pr.open` reads it.
- D-5 A commit made before `pr.open` contains the folder.
- D-6 With `mode: manual`, `pr.merge` ends `done · merge left to a person`, no
  `merge_pull` call reaches GitHub, and the origin branch's head tree has no folder.
- D-7 A template carrying the three rows of decision 2 validates with no error and nothing
  `unvalidated`, plans with no input beyond those a template without them needs, and plans
  `commit-removal`'s message as `chore: remove the working folder of issue #<n>
  (orchestrator)` and `remove-folder`'s command with the folder substituted.

### The test driver (integration ACs)

`test_issue_folder_removal_rows.py` owns a fixture template text (never a shipped file):
`git.worktree` (`mode: attach`, branch given) → `run:` writing `notes/PR.md` (a `# ` title
line and a body) and `notes/issue.md` → `git.commit` (`commit-notes`) → `git.push` → `pr.open`
(`body_file: notes/PR.md`, `closes`) → `run: rm -rf -- 'notes'` → `git.commit` (the fixed
removal message) → `git.push` (same branch, `retry: {max: 1, sync_first: true}`) → `pr.merge`
(`mode` from an input). It validates and plans the text with `plan_fixtures` (as
`tests/unit/application/templates/test_github_kinds.py:118-135` does), then drives the planned
rows after `checkout` in plan order through `executor_for(row.kind)`, each with a context built
from `a_context`/`without` over: `SubprocessGit` on a worktree the test created from a bare
`file://` origin (as `test_subprocess_git_worktrees.py:34-95`) on the declared branch and
recorded as `a_worktree(created_branch=True)`; `RealProcessRunner`; `FsWorkspace` rooted at the
worktree; `FakeGitHub`; `FakeRunStatus` answering `running`; `FakeClock`; `work_dir` under
`tmp_path`; `an_environment(repository_url="https://github.com/acme/widgets.git",
default_branch="main")`. It records each row's result and the call order, and stops at the
first row that does not end `done`. To model GitHub following the branch, after
`push-removal` the test rewrites the fake's pull request head to the worktree's HEAD and
scripts green checks for that sha (AC-3 positive, AC-2), or leaves the head at the first
push's sha (AC-3 negative). Only shared fakes are used; no new double is written.

## Test impact

No engine function, route, export, message or value changes. What changes is the text of two
shipped template files and one guide page.

| changed thing | callers | existing tests that read it, per lane | behaviour change declared |
| --- | --- | --- | --- |
| `templates/issue-bugfix.yaml`, `templates/issue-improvement.yaml` (three rows added) | `backend-api/src/orchestrator/main.py:160` (`load_shipped_templates`), `:175` (`seed_shipped`); `infrastructure/templates_loader.py:42` (shipped-name set) | unit: `tests/unit/application/templates/test_shipped_smoke.py:83,110,149,164,178` (invariants over every shipped file: seeds clean, validates with nothing unvalidated but `metrics.analyse`, graph self-contained, no indexed id, tree resolves); `tests/unit/test_main_templates_seed.py`, `tests/unit/test_templates_loader.py` (shipped directory loading, no issue-template content); `tests/unit/test_env_template_names.py:38-43` (the menu names `issue-bugfix`, `issue-improvement`) | none: every one stays green unchanged — names, inputs and validity are unchanged, and no test pins the rows (hard rule 6) |
| `guide/workflows/issues.md` (wording of `issue_folder` row, run-downs, stops table, manual section) | `make lint` → `scripts/check_guide.py` (Makefile `:53`); `make guide` → `orchestrator.tools.build_guide` (Makefile `:183-184`); served by `api/routers/guide.py:25-64` from `guide-build/` | unit: `tests/unit/test_check_guide.py`, `test_build_guide.py`, `test_build_guide_schemas.py`, `test_guide_coverage.py:19`, `test_guide_router.py`; e2e: `tests/e2e/test_guide.py`, `test_guide_package.py` — none contains `committed with the change` or any sentence of this page | none: structure-only checks, green unchanged |
| engine behaviour the new rows rely on (unchanged): `git_commit._commit`, `Git.stage`/`status`/`commit`, `git_push._push`, `pr_merge._find` | the walker via the registry (`application/steps/registry.py`) | unit: `tests/unit/test_git_commit_executor.py:69` (no changes → `done · no changes`), `:108` (untracked file is a change), `:175` (protected path parks); `tests/unit/test_git_push_executor.py:70,82,109,126`; `tests/unit/application/steps/test_pr_merge.py:456,477` (head must be the worktree's HEAD, `NOT_OURS`); `tests/unit/test_subprocess_git_worktrees.py:140,167,203,232,240` | none: pinned behaviour is exactly what the new rows need; no revision |
| `tests/e2e/templates/*.yaml` fixture set | `tests/unit/test_e2e_fixture_templates.py:89-91` (`CHAIN` names every file) | unit as named | none: AC-4's template is inline in its module, so no fixture file is added and `CHAIN` is not touched |

Skipped/xfail/fixme: none of the tests above is skipped, xfail or fixme; the web-client
(vitest, playwright) and dashboard lanes hold no reference to the issue templates, the guide
page or the kinds involved.

Search: backend unit (`backend-api/tests/unit`), backend e2e (`backend-api/tests/e2e`),
durability (`make durability`, same e2e tree), web-client unit + e2e (`web-client/tests`,
`web-client/src`), dashboard (`dashboard/`), deploy tests (`deploy-tests/`), `scripts/` for
`issue-bugfix`, `issue-improvement`, `issue_folder`, `workflows/issues`, `committed with the
change`, `pr.open`, `pr.merge`, `issue.read`, `NOT_OURS`/`not the commit this Run pushed`,
`load_shipped_templates`, `seed_shipped`, `CHAIN`; 4 callers, 24 tests.

## Verification

Commands that must pass (from the root `AGENTS.md`):

```bash
make lint        # ruff · mypy · import-linter · eslint · prettier --check · tsc · env-contract · guide pages (scripts/check_guide.py)
make test        # backend unit (pytest) + web-client unit (vitest), coverage thresholds unchanged
make e2e         # disposable aio-e2e stack, runs e2e-api (includes the new AC-4 module)
```

`make e2e-ui` is not required: no screen changes (`ui: no`). `make durability` is not affected
(no walker change) and is not required by this story.

Tests to add, one per acceptance criterion:

| AC | level | test (file :: name) | asserts |
| --- | --- | --- | --- |
| AC-1 | integration (unit lane, real git adapter) | `tests/unit/test_issue_folder_removal_commit.py::test_a_commit_whose_only_change_deletes_a_folder_makes_a_commit` | worktree with tracked `notes/` and nothing else modified; the folder is deleted by `RealProcessRunner` running `rm -rf -- 'notes'` through the `shell` executor; `GitCommitExecutor` with `SubprocessGit` ends `done`, `output_ref` is a sha equal to HEAD, reason is not `no changes`; `git ls-tree -r HEAD` lists no `notes/` path and `HEAD~1` lists them (D-1) |
| AC-2 | integration | `tests/unit/test_issue_folder_removal_rows.py::test_a_second_push_after_the_pull_request_opened_pushes_the_new_head` | `push-removal` ends `done`; the bare origin's branch sha equals the worktree HEAD, which is the removal commit, whose parent is the first push's sha (D-2) |
| AC-3 | integration | `…rows.py::test_merge_accepts_the_removal_commit_as_the_pull_requests_head` and `…rows.py::test_merge_parks_when_github_still_reports_the_first_push` | positive: fake head = removal sha, green checks → `merge` ends `done`, `merge_pull` called once with `sha=` the removal sha, every row `done`; negative: fake head left at the first push's sha → `merge` parks `push_rejected` with the exact `NOT_OURS` text, no `merge_pull` call (D-3) |
| AC-4 | end to end (`make e2e-api` in the disposable stack) | `tests/e2e/test_issue_folder_removal.py::test_the_branch_head_holds_no_working_folder_and_its_parent_does` | inline template (posted under a unique name): `git.worktree` (attach, unique branch) → `run:` writing `notes/PR.md`, `notes/issue.md` → `git.commit` → `git.push` → `run: rm -rf -- 'notes'` → `git.commit` with `chore: remove the working folder of issue #7 (orchestrator)` → `git.push`; Run ends `done`; read off the bare origin with `in_stack`: `git ls-tree -r --name-only <branch>` has no `notes/` path, `git log -1 --format=%s <branch>` is the fixed message, `git ls-tree -r --name-only <branch>~1` lists both files. The disposable stack has no GitHub, so `pr.open`/`pr.merge` are not in this template; their part of the sequence is AC-2, AC-3, AC-5, AC-7 |
| AC-5 | integration | `…rows.py::test_the_pull_request_body_is_pr_md_and_the_removal_runs_after_it` | `FakeGitHub.bodies[<n>]` equals the title and body `pr.open` derives from `notes/PR.md` as written (compared with `pr_open.full_body` over the file's text read before the removal); the recorded row order has `pr` `done` before `remove-folder` starts (D-4) |
| AC-6 | integration | `…rows.py::test_a_commit_before_the_pull_request_holds_the_working_folder` | `git ls-tree -r --name-only <commit-notes sha>` lists `notes/PR.md` and `notes/issue.md` (D-5) |
| AC-7 | integration | `…rows.py::test_manual_mode_ends_with_the_pushed_head_free_of_the_folder` | `mode: manual` → `merge` ends `done` with reason `merge left to a person`; `github.called("merge_pull") == []`; the bare origin's branch head tree has no `notes/` path (D-6) |
| AC-8 | unit | `tests/unit/application/templates/test_issue_folder_removal_plan.py::test_the_removal_rows_validate_and_plan_with_no_new_input` | a test-owned template with the issue templates' input shape and the three rows of decision 2 validates with no error and nothing unvalidated, plans with `plan_fixtures.inputs(values={branch, issue, issue_folder})` and no other value, and plans the message and command of D-7; the shipped files themselves are covered by the unchanged `test_shipped_smoke.py` invariants (seed, validate, resolve), which must stay green — no test reads the shipped rows (hard rule 6) |
| AC-9 | review | — | the reviewer reads `guide/workflows/issues.md`: the `issue_folder` row no longer says "committed with the change" and states R-7; `make lint` (guide page check) passes |

R-1 and R-3 on the two shipped templates are verified by the reviewer reading the template
diff: the three rows sit between `pr` and `merge` in both files, with the exact message of
decision 2, and nothing else in either file changed.
