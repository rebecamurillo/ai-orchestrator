---
title: Initiative spec — idea → ready-to-dev
---

# Initiative spec — idea → ready-to-dev

This procedure produces one thing: an **initiative folder, committed on one branch in the hub
repository, that the package's build (`templates/initiative-3-build-auto.yaml`) reads without
improvising** — and a PASS verdict from the gate proving it. In the package it is the spec
workflow (`templates/initiative-1-spec.yaml`): four conversations with the operator, then the gate. It
plans; it never creates a Run. After a PASS the orchestrator merges the folder into the hub's
default branch and starts the build itself.

The file format is the instance guide page `spec-folder` — authoritative, read it before
writing `epics.yaml`, `SPEC.md` or `stories.yaml`. The per-step contract is
`procedure/chain.md`; the state file is `procedure/initiative-md.md`. Nothing here restates
them.

The usual failures of this pipeline are projection or verification defects, not planning
defects: a story-file naming collision that halts every story, and an `install` command that
ships without ever having been executed. Steps 6 and 7 exist because of them and are not
optional.

## What it produces

```
<initiative_folder>/<slug>/    # in the hub repository, on spec/<slug>
  intake.md                    # the intake conversation
  INITIATIVE.md                # state and pointers — see procedure/initiative-md.md
  CONTEXT.md                   # step 0
  PRD.md                       # step 2
  DESIGN.md, EXPERIENCE.md     # step 3; EXPERIENCE.md alone, as a note, when no UI is in scope
  ARCHITECTURE.md              # step 4
  research/                    # step 1, when research or forging ran
  mockups/                     # step 3, files named by the story id they serve
  epics.yaml                   # step 5, commands added in step 6 — hub flavour, list order is execution order
  <spec_folder>/               # one per epic; bare folder name, never a repeated path
    SPEC.md                    # step 6
    stories.yaml               # step 5, checked in step 6
                               # stories/ is written by the dev loop — never pre-authored
  gate-result.md               # step 7
```

BMAD skills write to their own configured output folder. Move the artifact into the
initiative folder and record it under `artifacts:`; a dispatched agent sees the repository
and nothing else, and the merge refuses a spec branch that changed any path outside the
initiative folder.

## Input

**A new initiative.** The orchestrator creates the branch `spec/<slug>` from the hub's
default branch when the operator creates the initiative; the first message is the intake
conversation's first turn. The product step writes `INITIATIVE.md` with `phase: 0-context`
when it does not exist yet.

**A reopened step or a new gate round.** Read `INITIATIVE.md` frontmatter and resume at
`phase`. Do not re-run a completed step; do not trust an artifact that `artifacts:` does not
name. The turn's first message says why the step is open again: the gate's defects or the
operator's reason.

## The chain

Steps run in order. A conversation works through its steps, then ends on one batch that the
operator's one reply answers and closes (`procedure/chain.md` § One batch per conversation).

| # | phase | BMAD skill | reads | writes | ends on |
| --- | --- | --- | --- | --- | --- |
| 0 | `0-context` | `bmad-project-context` | hub + member repos, their `AGENTS.md`, branch state | `CONTEXT.md` | the member/workdir list and the BMAD version are written from the repositories; nothing is asked |
| 1 | `1-intake` | `bmad-deep-recon` or `bmad-forge-idea`, or neither | the idea, `intake.md`, `CONTEXT.md` | `research/` | the idea is clear enough to write requirements for, or is dropped |
| 2 | `2-requirements` | `bmad-prd` | idea, `CONTEXT.md`, `research/` | `PRD.md` | users, business rules, scope and acceptance are signed off |
| 3 | `3-ux` | `bmad-ux` | `PRD.md` | `DESIGN.md`, `EXPERIENCE.md`, `mockups/` | the mockups are accepted, or UI is declared out of scope |
| 4 | `4-architecture` | `bmad-architecture` | `PRD.md`, `EXPERIENCE.md`, `CONTEXT.md` | `ARCHITECTURE.md` | the invariants and the trade-offs are accepted |
| 5 | `5-breakdown` | `bmad-create-epics-and-stories` | `PRD.md`, `ARCHITECTURE.md` | `epics.yaml`, `<spec_folder>/stories.yaml` | the epic boundaries and the story list are accepted |
| 6 | `6-projection` | `bmad-spec` per epic, then hand checks | everything above | `<spec_folder>/SPEC.md`, the commands in `epics.yaml`, `commands_verified` | every command has run green in its own workdir |
| 7 | `7-gate` | `bmad-review`; the instance runs the preflight after a PASS | the projected files | `gate-result.md`, `gate` | verdict PASS, or the named defects |

Run each BMAD skill in a **fresh context** where the harness allows it (a subagent).
Planning skills are long; their working reasoning is not input to the next step. The
artifact on disk is the hand-off — if the next step needs something the artifact does not
say, the artifact is incomplete.

Record every decision that closes a step in `decisions:`, every point you decided in your
step file's `assumptions:`, every question you could not close in `open_questions:`.
`open_questions: []` is a precondition of the gate: an unanswered question is never absorbed.

## Step 0 is mandatory

Not `anytime`, not skippable, and not satisfied by what the operator tells you:

1. **The repositories.** The hub and every member under `repos/*`: what each one is, its
   package manager, its real install / test / quality-gate commands, its `AGENTS.md` rules.
   This is where the step-6 command strings come from.
2. **Branch state.** The base branch, and whether `feat/<slug>` already exists in a member.
3. **Existing initiative folders.** Their naming, their `epics.yaml` flavour, and whether
   the ids you intend to use are already taken.
4. **The method version.** The instance's `bmad_version` (the operator reads it with the
   `version` tool) against `installation.version` in the hub's
   `_bmad/_config/manifest.yaml`. Preflight does not check it, but a different one is not a
   note: the BMAD skills a dispatched agent runs are not the ones you authored for. Resolve
   it before step 6 — the instance's `repo-init` workflow bootstraps a repository that has
   none. A member needs no `_bmad/` and no `repo-init` Run when the build's repository is the
   hub.

`CONTEXT.md` is the output and the thing steps 2–6 cite. Write what you verified, not what
you guessed; step 0 asks the operator nothing.

## Step 3 runs only when UI is in scope

- No UI in scope → `EXPERIENCE.md` as one short note with `status: ui-out-of-scope`,
  `artifacts.ux` set to `null`, the skip recorded in `decisions:`.
- **Figma named but unreachable → stop and ask for the connector.** Do not improvise a
  spec from a screenshot or a description of a Figma file; a mockup invented at this step
  silently becomes the requirement.
- Otherwise default to HTML mockups, one file per screen.
- Mockups are committed under `<initiative folder>/mockups/` and named by the story id
  they serve (`mockups/{story_id}-*.html`), and the story's `description` names the path.
  A dispatched agent sees the repository, never this conversation.

UX comes after requirements and before architecture. Drawing a screen before the
requirement is pinned replaces the requirement.

## Step 6 — the projection

Step 5 wrote `epics.yaml` and each `stories.yaml` in the hub format. This step adds each
epic's `SPEC.md` and its verified commands, checks both files against the format, and proves
them.

### `epics.yaml`

A YAML list at `<initiative folder>/epics.yaml`; list order is execution order. Per entry,
hub flavour: `id`, `title`, `branch`, `spec_folder`, `workdir`, `install`, `test`,
`quality_gate`.

- `id` — quoted string, unique, and **prefix-free** against every other id in the file:
  `"1"` and `"1-a"` are refused, `"1"` and `"10"` are fine.
- `spec_folder` — a **bare folder name** relative to the initiative folder. The template
  joins `{initiative_folder}/{spec_folder}`; a repeated full path resolves to nothing.
- `branch` — `feat/<slug>`, the build's one branch. The build works on the branch it is
  given, but the list contract still requires the field.
- `workdir` — the member submodule's repository-relative path (`repos/api`), from step 0.
- `install` / `test` / `quality_gate` — **full** commands, `cd` included. The template
  never builds `cd {workdir} && …` for you. An omitted command plans that row
  `skipped · no command` — never an error, never green.

### Per epic: `<spec_folder>/SPEC.md` and `stories.yaml`

`bmad-spec` distils the epic's slice of `PRD.md` + `ARCHITECTURE.md` (+ `EXPERIENCE.md`)
into `SPEC.md`: frontmatter with `id`, `title`, `capabilities`, then `CAP-n` entries each
carrying an observable success criterion, a command wherever one exists. `stories.yaml` is
a list of `{id, title, description}` — the description is the agent's whole requirement,
since it gets that, `SPEC.md` and the project context and nothing more. The build's
spec-gate step blocks the Run on `TBD`/`TODO`/`???`, on an unresolved `open_questions:`, on
a SPEC that contradicts a story, and on a description that admits two incompatible
implementations — so write for that gate now.

### Never pre-author story files

`stories/` is absent when you finish. The dev loop writes `stories/{id}-*.md` as it works,
and done-detection reads frontmatter `status: done` from whatever that glob matches. A
pre-authored `{id}-{slug}.md` without that frontmatter is matched, read as the story's
file and halts the loop on every story. If the folder already holds pre-authored story
files, delete them in this step.

### No unexecuted command lands

**Rule: a command does not land in `epics.yaml` until it has exited 0 in its own
`workdir`, in this step.** For each epic, in the spec Run's checkout of the hub with
submodules checked out, from the hub root, run the exact string in order: `install`, then
`test`, then `quality_gate`.

- Record every run under `commands_verified` in `INITIATIVE.md`: epic id, kind, workdir,
  the exact command string, exit code, duration, timestamp, and `verified_in: scratch` for a
  run in a scratch copy.
- **The string that ran is the string that lands.** Do not tidy, shorten or re-order a
  command after verifying it; re-verify instead.
- A non-zero exit is a **blocker**, not a note: fix the command or the repository, re-run,
  and only then land it. Do not land it with a caveat, and do not drop the field to make
  the row `skipped` — a silently skipped verify is how an epic reports green having tested
  nothing.
- A command you deliberately omit is recorded as an omission with its reason in
  `decisions:`.
- A member with nothing to run yet is the one exception: its first epic carries no
  commands, and the later epics' commands are verified in a scratch copy
  (`procedure/chain.md` § *A member with nothing to run yet*).
- Where the harness supports subagents, one subagent per workdir runs that epic's three
  commands in parallel and returns the exit codes and durations; otherwise sequential,
  same records.

## Step 7 — the gate

The gate is the spec workflow's agent row; `procedure/chain.md` § Step 7 is its contract.
It reviews the projected files, checks the open questions and the command records, and writes
`gate-result.md` with `status: pass` or `status: fail` and, for `fail`, the `owners` whose
steps open again in the next round. A spec Run holds no instance token, so the instance
preflights the build itself after a PASS; a defect it finds in the spec files starts a new
round at the tech step.

## INITIATIVE.md

State and pointers, never content. The template and the field-by-field contract are
`procedure/initiative-md.md`; `phase` is what a resumed step reads, `artifacts` is how
anything finds the planning output. It is committed with every step that changes it, so the
state on the branch is the state.

## Subagents

Fan-out and verification only, where the harness supports them — otherwise sequential,
with the same order and the same records:

- step 0 — recon, one subagent per member submodule;
- step 1 — research fan-out;
- step 6 — command execution, one subagent per workdir;
- step 7 — one subagent per review lens.

**Never the batch.** Its questions and assumptions are written, and the operator's reply is
applied, in this context: a subagent cannot hold a decision the operator has not made yet.

## Rules

- Inside an orchestrator session (the environment has `ORCH_RUN_ID`) make no instance call:
  a session holds no instance token, and the instance that dispatched it is the version in
  use.
- One conversation, one batch; the operator's one reply answers and closes it.
- Step 0 is mandatory, asks nothing, and its facts come from the repositories.
- No command lands in `epics.yaml` unexecuted; a red command is a blocker.
- No story file is pre-authored.
- Ids are quoted strings, unique and prefix-free; `spec_folder` is a bare name.
- Never hardcode a template version.
- `open_questions` holds what you could not close; it is never emptied by deciding a point
  `procedure/chain.md` § Decide and record leaves to the operator.
- A persona never commits, pushes or switches branches: the spec workflow's own rows do.
- This procedure creates no Run.
