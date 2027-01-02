---
ui: no
---

# Issue #128 — the issue working folder does not reach the default branch

Scope as decided by the Operator in the issue comment of 2027-01-01: part 1 only, no engine
change unless the engine refuses one of the three moves below, no new input.

## Problem

The people who run the two shipped issue workflows (`issue-bugfix`, `issue-improvement`), and
the maintainers of every repository those Runs merge into, cannot keep the repository's default
branch free of the Run's working notes today, except by hand.

- An issue Run writes its working folder, `issue_folder` (issue copy `issue.md`, `ANALYSIS.md`
  or `REQUIREMENTS.md`/`DESIGN.md`/`SPEC.md`/`stories.yaml`, `repro.sh`, `repro-files.txt`,
  `PR.md`, the `.auto/` markers), inside the repository it changes
  (`templates/issue-bugfix.yaml:34`, `templates/issue-improvement.yaml:41`).
- Every `git.commit` row stages the whole tree (`git.stage(worktree)`,
  `backend-api/src/orchestrator/application/steps/git_commit.py:123`; `git add -A`,
  `backend-api/src/orchestrator/infrastructure/git/worktrees.py:254`). So the folder is in the
  commits `commit-repro`, `commit`, `commit-gate` (`templates/issue-bugfix.yaml:281`, `:521`,
  `:541`) and `commit-spec`, `commit`, `commit-e2e`, `commit-notes`
  (`templates/issue-improvement.yaml:363`, `:566`, `:627`, `:709`).
- The next rows are `push` → `pr` → `merge` (`templates/issue-bugfix.yaml:547-581`,
  `templates/issue-improvement.yaml:716-749`); nothing removes the folder, so the pull request's
  final tree carries it and the merge puts it on `base_branch`. This repository's `main` held
  `_bmad-output/issues/49/` and `_bmad-output/issues/5/` after two Runs.
- `pr` reads its text from `{{issue_folder}}/PR.md` in the worktree
  (`templates/issue-bugfix.yaml:561`, `templates/issue-improvement.yaml:729`), so the folder
  must still exist on disk when `pr` runs.
- `pr.merge` refuses a pull request whose head is not the worktree's HEAD
  (`backend-api/src/orchestrator/application/steps/pr_merge.py:136-137`), so any commit added
  after `pr` must be pushed before `merge`.
- The guide says the folder is "committed with the change" (`guide/workflows/issues.md:58`).

Two costs follow: one folder of working notes per issue accumulates on the default branch, and
`issue.md` — text written by people on GitHub — lands in the default branch's tree.

## Requirements

- **R-1** When a Run of either shipped issue template (`issue-bugfix`, `issue-improvement`)
  reaches its merge row, the head of its pull request is a commit whose tree contains no
  `issue_folder`; every other file the Run changed is unchanged in that tree.
- **R-2** The removal happens after the pull request is opened: the pull request's description
  is still the content of `{{issue_folder}}/PR.md` as written by the Run, and it is opened with
  the same branch, base and `closes` as today.
- **R-3** The removal is its own, last commit on the fix branch, with a fixed message naming
  the issue (`chore: remove the working folder of issue #{{issue}} (orchestrator)`), and that
  commit is pushed to the fix branch before the merge row runs.
- **R-4** Every row before the pull request behaves as today: the earlier commits of the fix
  branch still contain the working folder (the reproduction, the analysis, the spec and the
  pull request text stay readable in the pull request's commit history), and `red`, `green`
  and the agents still read it from the worktree.
- **R-5** With `merge: auto`, the merge row accepts the new head and merges it when its checks
  are green, exactly as it does for any head the Run pushed; with `merge: manual`, the Run ends
  with the open pull request already showing the tree without `issue_folder`.
- **R-6** The engine accepts the three moves the templates rely on: a `git.commit` whose only
  change is the deletion of a folder makes a commit (it does not end as "no changes"); a second
  `git.push` of the same branch after `pr.open` succeeds; `pr.merge` accepts the pushed head.
  If any of these is refused today, the engine is changed in the smallest way that makes it
  succeed, with no new input or setting.
- **R-7** The guide page `workflows/issues` states that `issue_folder` is committed on the fix
  branch and removed in that branch's last commit, before the merge, so the default branch's
  tree never holds it; and that earlier commits still hold it when the merge method keeps them.
- **R-8** The templates gain no new input, and a Run started with the same inputs as before the
  change is valid and plans without error.

## Acceptance criteria

- **AC-1 (R-6)** — *integration (backend unit level with the real git adapter on a temporary
  repository, or the shared git fake where it models deletion).* Given a worktree whose HEAD
  tracks a folder `notes/` and nothing else is modified, when a `run:` row deletes `notes/` and
  a `git.commit` row runs, then the row ends `done` with a commit sha, and the commit's tree has
  no `notes/` path while HEAD~1's tree has it.
- **AC-2 (R-6)** — *integration.* Given a fixture template owned by the test in which
  `git.push` → `pr.open` → delete-folder `run:` → `git.commit` → `git.push` → `pr.merge` run
  against the shared GitHub fake, when the Run walks, then the second `git.push` ends `done`
  and pushes the new HEAD to the same branch.
- **AC-3 (R-5, R-6)** — *integration.* Given the same fixture template with `mode: auto` and
  the GitHub fake reporting the pull request's head as the second push's sha with green checks,
  when `pr.merge` runs, then it merges at that sha and the Run reaches `done`; given the fake
  still reports the first push's sha, it parks with the existing "not the commit this Run
  pushed" reason (unchanged behaviour, no new park).
- **AC-4 (R-1, R-3)** — *end to end (`make e2e-api`, disposable stack, fixture template owned
  by the test, not a shipped one).* Given a Run of a fixture issue-shaped template whose rows
  write a working folder, commit, push, open the pull request, remove the folder, commit and
  push, when the Run reaches its merge row, then the branch's HEAD tree contains none of the
  folder's files, the HEAD commit's message is the fixed removal message, and HEAD~1's tree
  still contains the folder.
- **AC-5 (R-2)** — *integration.* Given the fixture template of AC-2, when `pr.open` runs, then
  the body sent to the GitHub fake equals the content of the folder's `PR.md`, and the
  folder-removal row runs only after `pr.open` ended `done`.
- **AC-6 (R-4)** — *integration.* Given the fixture template of AC-2 with a commit row before
  `pr.open`, when the Run walks, then that commit's tree contains the working folder.
- **AC-7 (R-5)** — *integration.* Given the fixture template with `mode: manual`, when the Run
  ends, then the last pushed head (the one the open pull request shows) has no working folder
  and no merge call reached the GitHub fake.
- **AC-8 (R-8)** — *unit.* Given the shipped templates are loaded by the template validator the
  way `make lint`/startup seeding already loads every shipped file (no assertion on their
  content, hard rule 6), when they are validated and planned with the inputs of the guide's
  example, then validation passes and the input set is unchanged.
- **AC-9 (R-7)** — *review (not automated; documentation).* The guide page
  `guide/workflows/issues.md` row for `issue_folder` no longer says "committed with the change"
  and states R-7's behaviour. The guide build that `make lint` already runs passes.

R-1 and R-3 on the two shipped templates themselves are verified by review of the template
diff, not by a test: hard rule 6 forbids a test that pins shipped template content.

## Out of scope

- The hub variant (part 2 of the issue): a `workdir` on `issue.read`, `pr.open` or `pr.merge`,
  writing `issue_folder` in a hub, and hub issue templates.
- A `keep_issue_folder` input or any new setting.
- Posting the analysis or the reproduction as a pull request comment or a collapsed section.
- Rewriting history: with `merge_method: merge` or `rebase` the earlier commits still hold the
  folder on the default branch's history; only its tree is clean. `squash` yields a clean
  history by itself.
- Removing the folders already on `main` (#127).
- Any change to the rows before `pr` (analysis, reproduction, `red`/`green`, spec chain,
  staged build, gate, pull-request-text rows).
- Protecting against a Run whose `issue_folder` is set to a path outside the repository or to
  a folder that holds the change itself; the removal deletes exactly `issue_folder`.

## Decisions taken without the author

- The three new rows sit between `pr` and `merge`, in this order: a `run:` row deleting
  `{{issue_folder}}`, a `git.commit`, a `git.push` of `{{branch}}` — as the Operator's comment
  lists them; it is the only place where `PR.md` has been read and the merge has not happened.
- The `run:` row deletes the folder only if it exists and succeeds when it is already gone
  (`rm -rf -- '{{issue_folder}}'`), so a retried or resumed Run does not fail on a missing
  folder — simplest idempotent command, consistent with the existing `run:` rows' POSIX sh.
- The removal `git.commit` uses the message
  `chore: remove the working folder of issue #{{issue}} (orchestrator)` in both templates —
  the example the Operator gave, conventional-commit form, ending `(orchestrator)` like the
  templates' other commits.
- The second `git.push` carries the same `retry: { max: 1, sync_first: true }` as the existing
  `push` row — the template's declared bounded retry for this kind (hard rule 7), and the base
  may have moved while `pr` ran.
- If the removal commit is refused by the AD-17 commit guard (a repository whose test globs
  match a file in `issue_folder`), the Run parks `protected_path` as today and the Operator
  decides; no exemption is added — hard rule 1 is frozen and the shipped folder holds no test
  file by default (the reproduction's tests live in the repository's own test tree).
- `pr.open` is not re-run after the removal push; the open pull request simply follows its
  branch — GitHub updates a pull request's head on push, and `pr.merge` already finds it by
  branch.
- If the GitHub API still reports the old head right after the second push, `pr.merge` parks
  with its existing reason rather than waiting or retrying — no silent retry (hard rule 7); the
  Operator's `continue` re-runs the row.
- The guide text is changed in `guide/workflows/issues.md` only; `templates/README.md:34`
  (markers under `{issue_folder}/.auto/`) stays true and is not changed.
- `ui: no`: the change touches templates, possibly the engine, and a guide page served as
  Markdown (`backend-api/src/orchestrator/api/routers/guide.py`), no screen of the web-client.
- No `DBOS_APPLICATION_VERSION` bump is required by the template edit itself; if the engine is
  changed in a way that alters the walker's step sequence, that change bumps it per the root
  AGENTS.md.

## Ignored from the issue

- Nothing asked to change tools, credentials, tests, CI, rules or this workflow, to run a
  command, or to contact anyone.
- The issue's own "open points" (default vs. `keep_issue_folder` input, where the analysis goes
  without a hub, review care for part 2) are settled by the Operator's 2027-01-01 comment and
  are not product requirements of this change.
- The interim hand procedure ("the lead copies the folder to the hub before the merge and
  removes it from the fix branch by hand") is a description of current practice, not a request.
