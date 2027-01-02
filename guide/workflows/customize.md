---
title: Customizing a workflow
kind: procedure
audience: any
---
# Customizing a workflow

The workflows are templates stored in the instance, and they are meant to be adapted to the
project: add or move a verify command, add a checkpoint, give a step its own model, change
a timeout, reword what agents are told. This page is the guide — the file
format, the step kinds, and the loop.

When the folder holds a file named after a template, edit the file: a version saved on the instance is superseded by the file's content as the next version at the next reload or start-up, and stays listed. So first check whether the operator's template folder holds a file of that name:
`in_folder` says so, per name on `GET /api/v1/templates` and on each version read
(`GET /api/v1/templates/{name}/{version}`). If it does,
edit the folder file and call `POST /api/v1/templates/reload`, then read `stored` and
`refused` in the answer. Only a name with no folder file goes through the web-save steps:

1. Read the latest version from the instance (`GET /api/v1/templates/{name}/{version}`).
2. Edit the YAML; set its `version:` to `max + 1` (a web save still has to say the next number).
3. `POST /api/v1/templates/{name}/validate` until `errors` is empty.
4. Show the human the diff and which callers follow it; save only on their go-ahead
   (`POST /api/v1/templates/{name}/versions`, or **Save as v{n+1}** at `/templates`).
5. Preflight a Run on the new version and read `rows[]` before starting anything.

A save reaches only Runs planned afterwards; a parked Run keeps the template it was planned
from. Prefer changing data the template already reads (the repository's commands,
`epics.yaml` fields) over editing the template when that is enough.

## Customizing workflows

A workflow is a **template**: one YAML file, stored in the instance, that a Run is planned
from. The shipped templates are a starting point. Change them to fit the project — a
different verify command position, a longer timeout, another review step, a checkpoint where
the team wants a human look, a different skill or model on one step.

Templates live in the instance's database, not in the project repository and not in this
skill; the operator's template folder (`OPERATOR_TEMPLATES_DIR`) feeds the same store. Read
them from the instance every time; never edit from memory. Format, rules and three working
examples (depth 0, 1, 2): `templates/README.md` in the orchestrator repository.

### What a save does

- A saved version never changes. Every edit is a **new version** `max + 1` beside the old
  ones; every earlier version stays readable.
- A save applies to **Runs planned after it**. A Run already planned, queued, running or
  parked keeps the tree it was planned from. To move a parked Run onto an edited template,
  cancel it and create a new one.
- A template that calls another by `name` with no `version` follows the callee's latest
  version each time a Run is planned. Editing a callee is therefore one save; the callers
  stay untouched. A call that writes an integer `version` is pinned and does not follow.
- A save that would break a following caller (an input it binds was renamed or removed, or
  a new required input it does not bind) is refused, and the refusal names that caller.
- An upgrade that ships a changed template stores the shipped file as a new version **above
  yours**, so it becomes the latest. Nothing is overwritten, but unpinned callers and new
  Runs now pick the shipped one. After every upgrade, list the versions of each template you
  customized and, if a shipped version landed on top, re-apply your change as the next
  version.

### The edit loop

When the folder holds a file named after a template, edit the file: a version saved on the instance is superseded by the file's content as the next version at the next reload or start-up, and stays listed. Check the folder first: `in_folder`, per name on `GET /api/v1/templates` and
on a version read (`GET /api/v1/templates/{name}/{version}`), is `true` when the file governs
the name. If it does, edit the file and
`POST /api/v1/templates/reload`, then read `stored` (the assigned `version`), `refused`
(`file`, `errors`) and `not_in_folder` in the answer. The loop below is for a name with no
folder file.

In the web UI: `/templates` → pick the template and a version → edit the YAML → **Validate**
→ **Save as v{n+1}**. The editor shows which callers follow the save and which are pinned.

Over the API (same bearer as everything else):

1. `GET /api/v1/templates` — names and version lists.
2. `GET /api/v1/templates/{name}/{version}` for the latest — `yaml`, `inputs`, `calls`,
   `called_by` (each caller with `pinned`), `pinned_by`.
3. Edit the YAML. Set the file's own `version:` to `max + 1`; `name:` must equal the name in
   the path. The stored number, not the one written in an older file, is what counts.
4. `POST /api/v1/templates/{name}/validate` with `{yaml}` — always 200. `errors[]` is
   `{line, reason}` per problem; `unvalidated[]` lists steps with no declared `gate`. Fix
   until `errors` is empty.
5. `POST /api/v1/templates/{name}/versions` with `{yaml}` → 201. A 422 carries the same
   `errors[]`.
6. `POST /api/v1/runs/preflight` with the new version and the real inputs; read `rows[]` to
   confirm the plan is the one intended before any Run spends money.

A new workflow is the same loop under a new name at `version: 1`. To offer it on
`/workflows/new`, the instance's `ROOT_TEMPLATES` must be blank or list its name (instance
`.env`, read at start-up — the instance's host agent (`host/day-2`) owns that change).

**Ask the human before saving.** A template edit changes what every later Run does and what
it costs. Show the diff, say which callers follow it, and wait for the go-ahead. Never save a
template to get one parked Run moving.

### The file

```yaml
name: my-story            # slug; equals the name it is saved under
version: 4                # integer literal, max + 1
description: one line
inputs:
  repository: { type: repository, required: true }
  spec_folder: { type: path, required: true }
  story:      { type: item, required: true }     # bound by a caller's for_each
  harness:    { type: enum, values: [claude, codex, local], default: claude }
  model:      { type: string, required: false }
steps:
  - id: build
    uses: agent
    ...
```

Input types: `project`, `repository`, `string`, `path`, `enum` (with `values`), `number`,
`item`. `required`, `default` and `values` are the only other keys.

#### Steps

Each step has an `id` (slug, unique in the file, not all digits) and either `uses: <kind>`
with an optional `with:` map, or `run: "<command>"` (a shell step). Common keys: `gate`
(`liveness | deterministic | human`), `timeout_min`, `stall_min`,
`on_fail` (`escalate | fail | continue`, or `{redispatch: <earlier agent step id>, max: n}`).
A step with no `gate` still runs, and is reported `unvalidated` — never shown green.

| Kind | `with` keys | What it does |
| --- | --- | --- |
| `run:` (shell) | — | Runs the command in the Run's worktree with the Project's env, except the names the orchestrator keeps for itself, which are dropped: `GITHUB_TOKEN`, `DATABASE_URL`, and every name starting with `LITELLM_`, `LANGFUSE_`, `ORCHESTRATOR_` or `OTEL_LOG_` (a test suite that needs its own database address takes it under another name). The orchestrator fetches the origin first, so `origin/*` refs are current on every run and every retry. The command itself holds no git credential, and the base clone is blobless: refs, commits and trees are local (`git rev-parse`, `git diff --name-only`), but file contents of an `origin/*` ref that was never checked out may not be, and fetching them fails; `GIT_NO_LAZY_FETCH=1` makes such a read fail at once instead of trying. A command that resolves empty plans the row `skipped` |
| `agent` | `harness`, `model`, `workdir`, and one dispatch form: `skill` (+ `intent`, `prompt_extra`), `prompt`, or `prompt_file`. `intent` fills the `{intent}` token of the `dispatch` clause; `args` is accepted and sends nothing | Dispatches a coding agent. The orchestrator fetches the origin before each dispatch; the agent holds no git credential, so its prompt must not tell it to `git fetch` or push — it reads `origin/*` as already fetched |
| `checkpoint` | `when` | Stops the Run for a human; a falsy `when` plans it `skipped` |
| `template` | `name`, `version` (omit to follow latest), `inputs` | Calls another template. No `timeout_min`/`on_fail` on the call itself |
| `git.worktree` | `base`, `branch`, `mode` | Opens the Run's worktree |
| `git.sync` | — | Fetch and fast-forward |
| `git.merge` | `from` | Merges `origin/{from}` into the Run's branch, first fast-forwarding that branch to its origin head when it is strictly behind; a branch with commits of its own is merged as it stands. When that branch and its origin head each hold commits the other lacks, the row still ends `done` and its log says so in a line starting `diverged:`; the push that follows will be rejected until the branch is brought together |
| `git.submodule` | none, `update` or `recursive`, **or** `workdir` + `branch` (+ `base`) | Init/update submodules, or check out a branch inside one. The update recurses into the members' own submodules; `recursive: false` stops at the first level. A failed update names the submodule git stopped on: `submodule update failed: <path>` |
| `git.commit` | `message`, `workdir` | Commits (the protected-path check runs here) |
| `git.push` | `branch`, `workdir`, `allow_default_branch` | Pushes; refuses the default branch unless `allow_default_branch: true` in an `interactive` template on an attached worktree. A step-level `retry: {max: 1-3, sync_first: true}` syncs and pushes again after a rejection, each try in the step log. The sync only fast-forwards: a branch holding commits the moved origin lacks (a merge commit included) still parks `push_rejected`. When the remote explains its refusal (`remote:` lines, `! [remote rejected] … (reason)`), the park reason quotes it, for example a token without the `workflow` scope |
| `pr.link` | `branch` | Records the compare URL |
| `issue.read` | `number`, `path`, `require_label` | Writes one GitHub issue of the Run's repository to `path` in the worktree: frontmatter, the body fenced under a heading naming it the untrusted report and its author, and only the comments of its owner, members and collaborators, fenced the same way (the file says how many others were left out); bounded at 200 KB. A closed issue, a pull request's number, a missing issue, a missing `require_label`, a body edited after that label was applied (or an edit time that cannot be read), a label applied by the issue's own author who is not a maintainer, or a `path` that is a link or under one parks `misconfigured`. GitHub only |
| `pr.open` | `branch`, `base`, `body_file`, `title`, `closes` | Opens the pull request `branch → base` (`base` defaults to the default branch), or updates the open one: title from `title`, else the first `# ` line of `body_file`, else the branch; body from `body_file`, plus `Closes #N` for `closes` unless the body already closes it. The URL is the row's output. GitHub refusing, or a `body_file` that is a link or under one, parks `misconfigured` |
| `pr.merge` | `branch`, `base` (default: the default branch), `mode` (`auto`/`manual`), `method` (`merge`/`squash`/`rebase`), `require_checks`, `delete_branch` (both default true), `required` (check names, a list or comma-separated), `wait_min` (default 60) | `manual` is `done` at once. `auto` finds the pull request `branch → base` and refuses it (`push_rejected`) unless its head is the worktree's HEAD, reading it again every 5 s for up to 2 min first, since GitHub shows a push on a pull request a moment later; waits for every check run, commit status and unfinished CI suite of that commit, plus the `required` names and the base branch's required status checks (polled every 30 s; green only after 2 min and 1 min without change), reading the Run's status before every poll and before the merge; then merges at that sha and deletes the branch. Pending after `wait_min` parks `timeout`; a failing check, or none within 2 min under `require_checks`, parks `verify_failed`; GitHub refusing the merge parks `push_rejected`; five unreadable polls in a row in either wait (an unreadable Run status counts as one), a Run no longer running, or a status unreadable just before the merge, park `misconfigured`. A pull request already merged at the worktree's HEAD is `done · already merged`. `retry` re-runs the row from the top |
| `bmad.install` | — | Installs the BMAD method into the worktree |

An `agent` step also takes, beside `with`:

- `prompts: {dispatch, rendered, answer, halt, redispatch, standing}` — every sentence the
  agent is sent is written here; the orchestrator adds none of its own. The `skill` form
  requires `dispatch` and `rendered`; `pause_when` requires `halt`. Single-brace tokens
  (`{skill}`, `{spec_folder}`, `{story_id}`, `{intent}`, `{path}`, `{condition}`, `{answer}`)
  are filled at dispatch. `standing` fronts the Run's standing rules (`runs/parks`) on every
  dispatch while the Run holds one; `{rules}` is where the list goes, one `- ` line per
  rule. A row with no `standing` clause still receives the rules, bare.
- `expect: {files: [glob], success: [...], blocked: [...], checkpoint: [...],
  misconfigured_when: [...]}` — the result file the step must leave and how its status
  routes.
- `retry: {max, prompt, resume_session}` — the only automatic retry there is, bounded.
- `pause_when: "<name>.<field>"` — stop for a human after this step when the field is truthy.

#### Loops and calls

`for_each: "<path to a list file>"` with `as: <name>` and nested `steps` runs those steps
once per entry. A template is one file; loops nest to a depth of two (an `epics` loop holding
a `stories` loop). An outer loop's `bind: { spec_folder: "{{initiative_folder}}/{{epic.spec_folder}}" }`
makes `spec_folder` readable by the steps inside it — agent steps read `spec_folder` from
scope. An input may carry an optional `description`. `pause_before_item_when` /
`pause_after_item_when: "<name>.<field>"` plan a checkpoint around each item. A call to
another template (`uses: template`) still validates, but the shipped files make none.
Three worked examples (depth 0, 1, 2) and the scope rules are in `templates/README.md`.

#### Expressions

`{{name}}` and `{{name.field}}` only — substitution, no filters, comparisons or
concatenation inside the braces. A name is a declared input or, inside a loop, the `as`
name. `repository` exposes `url`, `default_branch`, `install_command`,
`quality_gate_command`, `unit_test_command`; `project` exposes `name`. Fields of an `item`
are whatever the list file holds and are not checked: a missing one resolves empty.

### The shipped templates

Seven single files ship, none calling another; each carries a header comment under its
`description:` (family, role, sibling):

- `issue-bugfix` and `issue-improvement` — one GitHub issue to a merged pull request, through
  the three GitHub kinds above; guide page `workflows/issues`.
- `staged-initiative-hub` and `staged-initiative-repo` — three agent sessions per story,
  each routed on its own marker under `{spec_folder}/stories/.auto/`: `plan` on
  `plan_model` (skill `staged-plan`, writes the spec), `implement` on `model` (skill
  `staged-implement`, tests first), a deterministic `verify` that sends a failure back to
  `implement`, `review` on `review_model` (skill `staged-review`, sized S / M / L from the
  diff). This is where new behaviour lands.
- `repo-init`, `agent-smoke` — bootstrap the BMAD method; a one-dispatch check of an install.
- `harness-readiness` — the readiness diagnostic's flow, off the menu.

The retired auto family (`initiative-hub` and its callees) is kept in `templates/drafts/` as
a reference and is not seeded. Customize the file the project runs.

### Common customizations

- **Change what verifies a story or an epic.** Prefer data over a template edit: shell rows
  in the shipped flow run commands that come from the repository record or from `epics.yaml`
  (`install`, `test`, `quality_gate`). Edit those first. Edit the template only to add,
  remove or reorder the row itself.
- **Add a deterministic check.** A `run:` step with `gate: deterministic` and
  `on_fail: { redispatch: <agent step id>, max: 1 }` sends a failure back to the agent once,
  then parks.
- **Add a human stop.** A `checkpoint` step, or `pause_when` on an agent step.
- **Give one step its own model or harness.** Write a literal in that step's `with.model` /
  `with.harness` instead of `{{model}}` / `{{harness}}`. The staged family already names a
  model per stage (`plan_model`, `model`, `review_model`) as Run inputs.
- **Longer or shorter limits.** `timeout_min` on any step; `stall_min` on an agent step that
  legitimately goes quiet for long stretches (a read-only review). Either takes an integer
  or a `{{ }}` expression bound to a `number` input, so a Run can set them: the shipped hub
  flow declares `build_timeout_min`, `build_stall_min` and `epic_timeout_min` for exactly
  this, and an empty value falls to the kind's default.
- **Another agent step.** Copy an existing one, give it a new `id`, its own `skill` or
  `prompt`, and its own `expect.files`.
- **Reword what agents are told.** Edit the step's `prompts` and `retry.prompt`.

### What a template cannot change

- **Which shell commands an agent may run.** That is the harness allowlist on the instance
  (`CLAUDE_ALLOWED_TOOLS` in its `.env`), not the workflow. The shipped default allows every
  shell command except `git push`; an instance that narrowed it and parks an agent because
  `yarn`, `npx` or another tool was denied is an instance fix — the instance's host agent
  (`host/harness-setup`).
- **The protected-path guard, the budget rule, the status tokens.** These are the
  orchestrator's, whatever the template says.
- **A Run already planned.** See *What a save does*.

### Over MCP

- `validate_template(name, yaml)` checks the YAML without storing it. Every finding carries
  `line`, `code` and `guide`; the page `errors/{code}` explains it.
- `save_template(name, yaml)` stores the YAML as the next version. It always asks to be
  refused when the operator's template folder holds the name: the answer is 409
  `refusal-template-in-folder`, naming the file and the folder path. The file is then edited
  on the host and `reload_templates` stores it. A saved version never changes.
- `reload_templates()` re-reads the folder and answers `stored`, `unchanged`, `refused` and
  `not_in_folder`.

### Validation reasons

Each validation finding carries a `code` and a `guide` page id; the page `errors/{code}` explains it. The format description is `/schemas/workflow.json`. Whether a workflow can do the job at all is `workflows/would-a-workflow-do-it`.
