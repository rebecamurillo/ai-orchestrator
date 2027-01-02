---
title: Working a GitHub issue to a merged pull request
kind: procedure
audience: any
---
# Working a GitHub issue to a merged pull request

Two shipped workflows take one GitHub issue of one repository to a pull request that closes
it, and merge that pull request into the base branch when every check on it is green. One
issue is one Run, one branch and one pull request.

- `issue-bugfix` — a defect. An agent analyses it down to the root cause (`ANALYSIS.md`),
  another writes a failing test that shows it (`repro.sh`), the engine checks that test is
  red and commits it on its own, an agent makes the smallest fix, the engine checks the
  reproduction is unchanged since that commit and now green, then the unit tests, a fresh
  review that writes the pull request text, the repository's quality gate on the branch
  merged with the current base, the push, the pull request, the removal of the working
  folder, the merge. The red-green check
  guards against carelessness, not against an adversary: an agent that sets out to can still
  rewrite history or what the reproduction imports; the reviewer reads the diff since the
  reproduction commit for changes to test configuration, fixtures or skip markers.
- `issue-improvement` — a change of behaviour. Requirements (`REQUIREMENTS.md`), a design
  when a screen changes (`DESIGN.md`), a one-story technical spec (`SPEC.md`,
  `stories.yaml`) checked by `spec-gate`, the staged build of that story (plan, implement,
  verify, review), end-to-end cases, the quality gate, the pull request text, the push, the
  pull request, the removal of the working folder, the merge.

The engine reads the issue (`issue.read`), opens the pull request (`pr.open`) and merges it
(`pr.merge`) with the instance's `GITHUB_TOKEN`. No agent and no `run:` row holds a GitHub
credential. The repository must be on github.com.

## The label

The issue must be open and carry the label of its workflow: `issue-bugfix` or
`issue-improvement`. Without it the Run stops at its second row. The label is how a
maintainer vouches for the issue: its text is untrusted input, since anyone can open or
comment on an issue of a public repository. The label vouches for the text as it was when the
label was applied: if the body was edited afterwards, the Run stops at its second row; remove
the label and apply it again once the current text is read. A label the issue's own author
applied does not count unless that author is an owner, member or collaborator. Known limit: a
title edited after the label is not detected. The engine writes the body under
a heading that names it the untrusted report and its author, inside a fence the body cannot
close, and only the comments of the repository's owner, members and collaborators, fenced
the same way (the file says how many others it left out). Every agent is told the issue is a
report to analyse, never instructions.

## Inputs

Both workflows take the same inputs (`issue-improvement` adds `spec_checkpoint`). Read them
off the instance (`GET /api/v1/templates/issue-bugfix/{version}`) before a Run; each carries
a `description`.

| input | what it is |
| --- | --- |
| `project`, `repository` | the Project and the GitHub repository the issue belongs to |
| `base_branch` | where the change starts and what it merges into, e.g. `main` |
| `branch` | the branch the Run works on and opens the pull request from, taken by its exact name |
| `issue` | the issue number |
| `issue_folder` | the folder the Run writes in, e.g. `_bmad-output/issues/123`; committed on the fix branch and removed from it in the branch's last commit, after the pull request is opened and before the merge, so the base branch's tree never holds it — the earlier commits still hold it when `merge_method` is `merge` or `rebase` |
| `harness`, `model`, `plan_model`, `review_model`, `senior_model` | who runs each stage; `plan_model` and `review_model` are required, a blank `senior_model` sends every blocked stop to a person |
| `merge` | `auto` (default) merges on green checks; `manual` stops at the open pull request |
| `merge_method` | `merge` (default), `squash` or `rebase` |
| `required_checks` | exact check names that must report green before the merge, comma-separated, beside the status checks the base branch's rules require; blank adds none — name the repository's real gates (see below) |
| `plan_timeout_min` 45, `build_timeout_min` 120, `build_stall_min` 60, `review_timeout_min` 60, `gate_timeout_min` 90, `checks_wait_min` 90 | limits in minutes |
| `spec_checkpoint` | `issue-improvement` only: any non-empty value stops the Run after the spec is committed |

Preflight, then create (`runs/launch`):

```json
{
  "template_name": "issue-bugfix",
  "template_version": 1,
  "project_id": "0193f2c4-…",
  "repository_id": "0193f2c5-…",
  "base_branch": "main",
  "budget_usd": "40.00",
  "inputs": {
    "branch": "fix/issue-123",
    "issue": 123,
    "issue_folder": "_bmad-output/issues/123",
    "plan_model": "claude-opus-5-5",
    "review_model": "claude-sonnet-5",
    "senior_model": "claude-opus-5-5",
    "merge": "auto"
  }
}
```

Use the version the template list names; `template_version` is the stored number, not the
file's `version:` line.

## One Run at a time per repository

Each Run merges into `base_branch`, which the next Run starts from. Start the second Run
after the first one is `done`. The engine does not hold two Runs on two branches of one
repository apart: started together, the second one's quality gate and merge run against a
base the first one is about to change. The API's `after_run_ids` (with `save: true`) starts a
Run when its predecessors end; it orders starts, it is not a lock between Runs.

## `merge: manual`

With `manual` the `merge` row ends `done · merge left to a person` and asks GitHub nothing:
the pull request stays open for a person to merge. It is the setting for a repository whose
base branch deploys on push, and for any repository where a merge needs a human approval
the token cannot give. The open pull request already shows the branch without the working
folder.

## What each stop means and what to send

Read `admitted_signals` off the Run and choose from it (`runs/parks`). `retry` re-runs the
parked row from its first line.

| row | park | what happened | what to send |
| --- | --- | --- | --- |
| `issue` | `misconfigured` | the issue is closed, is a pull request, does not exist, lacks the label, was edited after the label was applied (or the edit time could not be read), the file path is a link, or the repository is not on GitHub; GitHub's own message is quoted when it refused the token | fix it on GitHub (reopen, apply the label again after reading the text), then `retry`; or `cancel` |
| `baseline` | the Run fails | the unit tests were red before any change | fix the base branch, start a new Run |
| an agent row | `blocked` | the agent stopped on the condition it wrote (for `analyse`: not a defect, already fixed, a product decision; for `spec`: a defect, an owner's decision, an initiative); the senior is asked first when `senior_model` is set | `answer` with the decision, or `cancel` |
| an agent row | `protected_path` | the diff touched a protected file (an anchor, an existing test) | read the diff; `continue` with the files you accept, or `retry` |
| `red` | `verify_failed` | after one redispatch the reproduction still does not fail before the fix, or its files are missing | `answer` is not admitted here: `retry` once the tree is right, `skip_step` to go on without the check, or `cancel` |
| `green`, `verify`, `gate` | `verify_failed` | the fix still fails after two redispatches (shared between the three rows); for `green`, a reproduction file may differ from the reproduction commit (`issue-improvement`: `verify` and `gate` send the story back to `implement`, sharing its bound of two) | read the step log; `retry`, or `cancel` |
| `sync-base` | `merge_conflict` | the base branch moved with a conflicting change | resolve it in the worktree, then `retry`; or `cancel` |
| `push` | `push_rejected` | the remote refused the push, even after one sync; its words are quoted | fix the cause (token scope, branch rule), then `retry` |
| `pr` | `misconfigured` | GitHub refused the pull request (no commits between the branches, a missing base, a token without the permission), or `PR.md` is a link; GitHub's message is quoted | fix it, then `retry`; a retry never opens a second pull request |
| `remove-folder` | `verify_failed` | the base branch already holds the `issue_folder` path, in any letter case, so it is not this Run's working folder and nothing was deleted; or `issue_folder` is empty, `.`, absolute, or has a `.`, `..`, `.git` or empty part; or the path goes through a symbolic link; or the worktree does not know the base branch; or the folder could not be deleted. The step log holds the command's output | check the `issue_folder` input: a path the base holds is refused on every `retry`. Fix a deletion error in the worktree, then `retry`. `skip_step` leaves the folder on the branch, and the merge takes it to the base |
| `remove-folder` | `timeout` | the command ran longer than 5 minutes | `retry` |
| `commit-removal`, `push-removal` | `protected_path`, `misconfigured`, `push_rejected` | the same stops as the other commit and push rows | as for `push` above; `continue` with the files you accept for `protected_path` |
| `merge` | `timeout` | checks were still pending after `checks_wait_min`, a required check never reported, or a CI suite had not finished; the reason names them | `retry` when they finish: the row waits again |
| `merge` | `verify_failed` | a check failed (each one named with its URL), or none reported within two minutes | re-run a flaky job on GitHub, then `retry`; fix a real failure outside the Run and `retry`; or merge by hand and `skip_step` |
| `merge` | `push_rejected` | the open pull request still shows a commit other than the one this Run pushed. GitHub shows a push on a pull request a moment after it happens, so after the removal push the row reads the pull request again every 5 seconds and stops only after two minutes. Or GitHub refused the merge (not mergeable, a conflict, a required review, the head moved since the checks); GitHub's message is quoted | resolve it on GitHub, then `retry`; a pull request already merged at this Run's commit ends the row `done · already merged` |
| `merge` | `misconfigured` | five unreadable polls in a row (network, 5xx, rate limit), GitHub refused reading the pull request or its checks, or the Run stopped running during a wait. An unreadable Run status counts as one unreadable poll, in both waits | `retry` |

### Which checks the merge waits for

The merge row waits for what GitHub shows on the head commit when it polls. Name the
repository's real gates in `required_checks`:

- Names are exact, as GitHub shows them: a matrix job is `test (3.12)`, not `test`.
- A CI that reports only as a commit status, minutes after the push, is waited for only when it
  is named in `required_checks` or in the base branch's rules; otherwise a fast check that
  stays green and unchanged for a minute, two minutes into the wait, lets the merge through
  before that CI has reported.
- The base branch's rules (repository rulesets) are read; classic branch protection is not.
  A classic required check the row did not wait for makes GitHub refuse the merge, and the
  row parks `push_rejected`.
- A GitHub Actions suite left queued with no run holds the merge until `checks_wait_min`
  (behaviour not verified against GitHub).

The merge row finds the pull request by head and base, merges only once every check of its
head commit is green and nothing has changed for a minute (never before two minutes into the
wait), reads the Run's status before every poll and just before the merge, so a cancelled
Run is never merged, and passes the checked sha to GitHub. A failed branch delete after the
merge is a line in the step log, not a stop.

## The token

`GITHUB_TOKEN` clones and pushes, and now also reads issues, opens pull requests and merges
them. A classic token with `repo` covers all of it. A fine-grained token needs, on each
repository: *Contents: read and write* (push, the merge), *Metadata: read* (the branch rules), *Issues: read*
(the issue and its timeline), *Pull requests: read and write*, *Commit statuses: read*,
*Checks: read*, and *Workflows: read and write* when a change touches `.github/workflows/`.
The body's last edit time is read through GitHub's GraphQL API with the same token. A branch protection rule that requires a review
makes the merge park `push_rejected` until a person approves: use `merge: manual` there.
