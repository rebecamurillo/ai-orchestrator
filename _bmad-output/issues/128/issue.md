---
number: 128
title: "Issue workflows: the working folder should not reach the default branch; hub variant"
state: "open"
labels: ["enhancement", "issue-improvement", "P3"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/128"
created_at: "2026-12-31T12:22:28Z"
updated_at: "2027-01-01T11:05:30Z"
fetched_at: "2027-01-02T01:45:57.440453Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
## What happens today

An issue Run (`issue-bugfix`, `issue-improvement`) writes its working folder, `issue_folder`, in the repository it fixes and commits it on the fix branch: a copy of the issue (`issue.md`), `ANALYSIS.md`, the reproduction script, `PR.md` and one marker per step. The pull request carries the folder, so a merge puts it on the default branch. After two Runs this repository's `main` held `_bmad-output/issues/49/` and `_bmad-output/issues/5/`.

Two costs:

- The default branch collects one folder of working notes per issue. They are a record of the Run, not part of the product.
- `issue.md` reproduces text people wrote on GitHub. Whatever it names is then in the repository's history.

## What the owner decided (2026-12-31)

A member repository's default branch holds code only. In a hub setup the working folder of an issue Run belongs in the hub, beside the initiative folders (`issues/{repository}/{number}/`). Until the templates do it, the lead copies the folder to the hub before the merge and removes it from the fix branch by hand. #127 removes the two folders already on `main`.

## What is asked

The templates should leave the default branch without the working folder, with no hand work. Two parts, which can land separately:

1. **Any repository:** the folder does not reach the default branch. One way: a row before `pr.open` removes `issue_folder` from the branch in a last commit, after `PR.md` was read into the pull request text. The `red` and `green` rows read the reproduction from an earlier commit, so that evidence stays in the branch's history. The analysis could go into the pull request as a comment or a collapsed section so it is not lost.
2. **A hub:** an issue Run started on a hub writes `issue_folder` in the hub and works on the member through its submodule, as a build Run does, while `issue.read`, `pr.open` and `pr.merge` act on the member repository. That needs those three kinds to accept the member (a `workdir`, as `agent`, `git.commit` and `git.push` already do, AD-14) and a hub variant of the two templates.

## Open points

- Whether part 1 is the default for every install or an input (`keep_issue_folder`).
- Where the analysis goes when the folder is removed and there is no hub.
- Part 2 changes what `pr.open` and `pr.merge` target: it needs the same care as the first version of those kinds (a second review before the pull request is called ready).

The guide page `workflows/issues` says the folder is "committed with the change"; it changes with part 1.
```

## Comments

### Comment by BeckyM-ai (COLLABORATOR), 2027-01-01T11:05:28Z

```text
Decision 2027-01-01 (Operator, on the lead's recommendation): part 1 only. The two issue templates remove `issue_folder` in a last commit after the pull request is opened, with no engine change and no new input. Part 2 (the hub variant) is dropped.

**State on main (808ec9a3):**
- Every `git.commit` row stages the whole tree (`application/steps/git_commit.py:106`). So `issue_folder` is in each commit of the fix branch, and the merge puts it on the default branch:
  - `templates/issue-bugfix.yaml`: rows `commit-repro`, `commit`, `commit-gate` at lines 281-286, 521-525, 541-545;
  - `templates/issue-improvement.yaml`: rows `commit`, `commit-e2e`, `commit-notes` at lines 566, 627, 709.
- `pr.open` reads `body_file: {{issue_folder}}/PR.md` from the worktree (`issue-bugfix.yaml:555-562`, `issue-improvement.yaml:723-729`). So the folder must still be on disk when that row runs.
- `pr.merge` merges only when the pull request head is the worktree's HEAD (spine AD-9, `pr.merge` row). A push after `pr.open` updates that head.
- `guide/workflows/issues.md:58` says the folder is "committed with the change".

**Expected**
- In both shipped templates, between `pr` and `merge`, add three rows:
  1. a `run:` row that deletes `{{issue_folder}}` from the worktree;
  2. a `git.commit` row with a fixed message, for example `chore: remove the working folder of issue #{{issue}} (orchestrator)`;
  3. a `git.push` row for `{{branch}}`.
  `pr.merge` then merges a head whose tree has no `issue_folder`. With `merge: manual` the open pull request shows the same tree.
- The rows before `pr` do not change. `red`, `green`, `commit-repro` and the agents still read and commit the folder. The analysis and reproduction stay in the pull request's commits.
- `guide/workflows/issues.md` says the folder is committed on the fix branch and removed in its last commit, before the merge.
- Proof, with no test that reads `templates/*.yaml` (hard rule 6). An engine test over a fixture template owned by the test shows three things:
  - a `git.commit` whose only change is a deleted folder makes a commit;
  - a second `git.push` after `pr.open` succeeds;
  - `pr.merge` accepts the new head.
  If the engine refuses any of these, that refusal is the defect to fix, in the smallest way.

**Out of scope**
- The hub variant: `workdir` on `issue.read`, `pr.open` or `pr.merge`, and hub templates.
- A `keep_issue_folder` input or any new setting.
- Posting the analysis as a pull request comment.
- Rewriting history. With `merge_method: merge` or `rebase`, earlier commits still hold the folder. Only the default branch's tree is clean.
- Removing folders already on `main` (#127).

Ready for `issue-improvement`.
```
