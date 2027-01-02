# feat: issue templates remove the working folder in a last commit before the merge (#128)

## What changes

A Run of `issue-bugfix` or `issue-improvement` now ends its fix branch with one extra commit
that deletes `issue_folder`. After the `pr` row has opened the pull request from
`{{issue_folder}}/PR.md`, three new rows run before `merge`, in both templates:

- `remove-folder` — `run: "rm -rf -- '{{issue_folder}}'"` (succeeds if the folder is already
  gone);
- `commit-removal` — `git.commit` with the message
  `chore: remove the working folder of issue #{{issue}} (orchestrator)`;
- `push-removal` — `git.push` of `{{branch}}` with `retry: { max: 1, sync_first: true }`, like
  the existing `push` row.

What a user sees:

- The pull request's head, and so the tree `merge` merges into the base branch, holds no
  `issue_folder`; every other file the Run changed is unchanged.
- The pull request's description is still the content of `PR.md`; the branch, base and
  `closes` are the same as before. `pr` is not re-run: the open pull request follows its
  branch, and `pr.merge` compares its head with the worktree's HEAD, which is now the removal
  commit.
- The earlier commits of the branch still hold the folder, so the reproduction, analysis,
  spec and pull request text stay readable in the pull request's history. With
  `merge_method: merge` or `rebase` those commits reach the base branch's history; only its
  tree is clean.
- With `merge: manual`, the open pull request already shows the branch without the folder.
- The guide page `guide/workflows/issues.md` says so: the `issue_folder` input row, the two
  run-downs (which now list "the removal of the working folder" before the merge), the
  `merge: manual` paragraph, and two new rows in the stops table (`remove-folder` ·
  `verify_failed`; `commit-removal`, `push-removal` · `protected_path`, `misconfigured`,
  `push_rejected`).

No file under `backend-api/src/` changes: no engine, API, migration, setting,
`contracts/openapi.json` or `DBOS_APPLICATION_VERSION` change. The templates gain no input.

## Why

An issue Run writes its working folder (`issue.md`, `ANALYSIS.md` or
`REQUIREMENTS.md`/`DESIGN.md`/`SPEC.md`/`stories.yaml`, `repro.sh`, `PR.md`, the `.auto/`
markers) inside the repository it changes, and every `git.commit` row stages the whole tree
(`git add -A`). Nothing removed the folder before `push` → `pr` → `merge`, so the merge put it
on the base branch: this repository's `main` held `_bmad-output/issues/49/` and
`_bmad-output/issues/5/` after two Runs. One folder of working notes per issue accumulated on
the default branch, and `issue.md` — text written by people on GitHub — landed in the default
branch's tree. The folder cannot simply be dropped earlier, because `pr` reads `PR.md` from the
worktree, and `pr.merge` refuses a head that is not the worktree's HEAD, so a commit added
after `pr` has to be pushed before `merge`.

Scope, per the Operator's issue comment of 2027-01-01: part 1 only (no hub variant), no engine
change unless the engine refused one of the moves, no new input.

## Decisions taken without the author

From REQUIREMENTS.md:

- The three rows sit between `pr` and `merge`, in the order `run:` delete → `git.commit` →
  `git.push`: the only place where `PR.md` has been read and the merge has not happened.
- The delete is `rm -rf -- '{{issue_folder}}'`, idempotent, so a retried or resumed Run does
  not fail on a missing folder.
- The removal commit message is `chore: remove the working folder of issue #{{issue}}
  (orchestrator)` in both templates.
- The second `git.push` carries the same `retry: { max: 1, sync_first: true }` as the existing
  `push` row (hard rule 7's declared, bounded retry), since the base may have moved while `pr`
  ran.
- A removal commit refused by the AD-17 commit guard (a repository whose test globs match a
  file that existed in `issue_folder` before the Run) parks `protected_path` as today; no
  exemption is added.
- `pr.open` is not re-run after the removal push.
- If GitHub still reports the old head right after the second push, `merge` parks
  `push_rejected` with its existing "not the commit this Run pushed" reason; nothing waits or
  retries. The Operator's `retry` re-runs the row.
- Only `guide/workflows/issues.md` changes; `templates/README.md` stays as is.
- `ui: no` — no web-client screen changes.
- No `DBOS_APPLICATION_VERSION` bump: template rows are data, not the walker's step sequence.

Added by the spec:

- No engine change. The investigation found the engine already accepts the three moves R-6
  names: `git add -A` stages a deletion and porcelain lists it as `D`, so a deletion-only
  commit is not "no changes"; a second push of the branch is an ordinary fast-forward; and
  `pr.merge` compares the pull request's head with the worktree's HEAD. The tests below
  confirm each move.
- The rows are identical in both templates, with the ids `remove-folder`, `commit-removal`,
  `push-removal` and `timeout_min: 5` on the delete row.
- The AC-4 end-to-end template is inline in its test module, so no file is added to
  `tests/e2e/templates/` and its `CHAIN` list is untouched.

Added by the build: none. The review marker records 0 findings.

## Tests

New test files only; no existing test file changed.

| AC | level | test |
| --- | --- | --- |
| AC-1 (R-6) deletion-only commit makes a commit | integration, unit lane (real `SubprocessGit` on a `file://` origin) | `backend-api/tests/unit/test_issue_folder_removal_commit.py::test_a_commit_whose_only_change_deletes_a_folder_makes_a_commit` |
| AC-2 (R-6) second push after `pr.open` pushes the new head | integration, unit lane (real git, `FakeGitHub`, test-owned fixture template) | `backend-api/tests/unit/test_issue_folder_removal_rows.py::test_a_second_push_after_the_pull_request_opened_pushes_the_new_head` |
| AC-3 (R-5, R-6) merge accepts the removal head; parks on the old head | integration, unit lane | `…/test_issue_folder_removal_rows.py::test_merge_accepts_the_removal_commit_as_the_pull_requests_head`, `…::test_merge_parks_when_github_still_reports_the_first_push` |
| AC-4 (R-1, R-3) branch HEAD has no folder, HEAD~1 has it, fixed message | end to end (`make e2e-api`, disposable `aio-e2e` stack, inline fixture template) | `backend-api/tests/e2e/test_issue_folder_removal.py::test_the_branch_head_holds_no_working_folder_and_its_parent_does`; `backend-api/tests/e2e/test_issue_128_working_folder_last_commit.py::test_ac4_the_last_commit_removes_only_the_working_folder` (also checks that a changed file outside the folder keeps the same blob and that HEAD~1..HEAD touches only the folder) |
| AC-5 (R-2) PR body is `PR.md`; removal runs after `pr` | integration, unit lane | `…/test_issue_folder_removal_rows.py::test_the_pull_request_body_is_pr_md_and_the_removal_runs_after_it` |
| AC-6 (R-4) commit before `pr.open` holds the folder | integration, unit lane | `…/test_issue_folder_removal_rows.py::test_a_commit_before_the_pull_request_holds_the_working_folder` |
| AC-7 (R-5) manual mode: pushed head has no folder, no merge call | integration, unit lane | `…/test_issue_folder_removal_rows.py::test_manual_mode_ends_with_the_pushed_head_free_of_the_folder` |
| AC-8 (R-8) rows validate and plan with no new input | unit (test-owned template with the issue templates' input shape) | `backend-api/tests/unit/application/templates/test_issue_folder_removal_plan.py::test_the_removal_rows_validate_and_plan_with_no_new_input` |
| AC-9 (R-7) guide wording | review | — `guide/workflows/issues.md` diff; the guide page check in `make lint` |

`test_issue_folder_removal_rows.py` also holds
`test_every_kind_the_fixture_names_has_an_executor`, which checks that every kind in the
fixture template resolves to a registered executor.

No test reads the shipped `templates/*.yaml` (hard rule 6). The shipped files stay covered by
the existing `tests/unit/application/templates/test_shipped_smoke.py` checks (seed, validate,
resolve), unchanged and passing. R-1 and R-3 on the two shipped templates are checked by
reading the template diff: the same three rows in both files, between `pr` and `merge`,
nothing else changed.

Existing tests changed: none.

Recorded results (implement, review and e2e markers): the three new unit modules and
`test_shipped_smoke.py` passed; `make lint`, `make test` and `make e2e` passed in the
implementer's run. The first `make e2e` attempt failed at clone-check in three existing
modules, because on that host the fixture helper wrote the fixture repository to a local
`/work/e2e-fixtures` the `aio-e2e` backend could not see. It passed once that directory was
read-only for the run, which sends the helper through the container. No file changed for it.
The e2e step ran both AC-4 modules in a freshly built `aio-e2e` stack (2 passed).

## Not verified

- No command in this Run used real GitHub. The claims that GitHub moves an open pull request's
  head when its branch is pushed, and that `pr.merge` then sees the removal commit, rest on
  the `FakeGitHub` tests: after `push-removal`, those tests set the fake's head by hand.
- How often GitHub still reports the old head right after the second push, which would make
  `merge` park `push_rejected`, was not measured.
- No Run of the shipped `issue-bugfix` or `issue-improvement` templates was walked end to end
  with the new rows. The end-to-end tests use fixture templates and include no `pr.open` or
  `pr.merge`: the disposable stack has no GitHub.
- Nothing tested a `protected_path` park on the removal commit in a repository whose test
  globs match a file in `issue_folder`.
- AC-9 (guide wording) is checked by review only.
- The `make lint`, `make test` and `make e2e` results above come from the implementer's and
  e2e step's runs. This pull-request-text step ran no gate.
- This branch itself still carries `_bmad-output/issues/128/`. This step did not check
  whether this Run's own template removes it before the merge.
