---
title: The chain, step by step
---

# The chain, step by step

The per-step contract behind `procedure/spec.md`. One section per step: the BMAD skill, what
it reads, what it writes, the checks that must hold before the step is closed, and what it
puts in its conversation's batch. The file formats are the instance guide page
`spec-folder`; the endpoints are the guide page `api`. A step session runs inside the
instance and reads a guide page as a file: `spec-folder` is `/app/guide/spec-folder.md`.

How the steps map onto the package's spec workflow (`templates/initiative-1-spec.yaml`):

| Conversation step | Persona | Chain steps | Closes on |
| --- | --- | --- | --- |
| `intake` | `agents/intake-router.md` | before step 0: classify and group what the operator brought | `intake.md` `status: final` |
| `product` | `agents/product-lead.md` | 0 context, 1 research, 2 requirements | `PRD.md` `status: final` |
| `ux` | `agents/ux-designer.md` | 3 UX | `EXPERIENCE.md` `status: final` or `ui-out-of-scope` |
| `tech` | `agents/tech-lead.md` | 4 architecture, 5 breakdown, 6 projection | `ARCHITECTURE.md` `status: accepted` |
| `gate` (an agent row, no conversation) | — | 7 the gate | `gate-result.md` `status: pass` or `fail` |

The conversation step `intake` and chain step 1 are different things: the first sorts the
request into one initiative, the second researches it when research changes a decision.

Each step ends by writing `INITIATIVE.md`: the new `phase`, the new `artifacts` entry, any
`decisions` and `open_questions`. The orchestrator commits and pushes the initiative folder on
`spec/{slug}` after each step closes; a persona never commits, pushes or switches branches.

## Closing a step in the instance

In a conversation step of the spec workflow, the step closes on the operator's word and on the
step file together: the operator says so in their own words, in any language, and the agent
confirms in one line, sets the step file's done word and writes the attestation the row's
close instruction names. Agreement with one point is not a close word.

A message that begins with `[the operator's agent] ` is the operator's own agent speaking for
them over MCP. Treat it as theirs and answer it as you would answer them; a close word in it
counts as theirs. The one-line confirmation then records that their agent closed the step.
The rest is unchanged: without the attestation and the done word nothing closes, whoever sent
the word.

### One batch per conversation

A conversation works through every chain step it covers on its own proposals, then ends on
one numbered batch in two parts: **Questions**, each with your proposal, and **Decided for
you — reply to change any**, each assumption with what you decided and why, data and
contract assumptions first. A reply that accepts the batch ("ok", in any language) accepts
every proposal and is the close word. A reply that answers or changes items and holds a close
word closes once you have applied it, unless it raises a new question; otherwise apply it and
present a batch of only what changed. A stop on a fact (a missing member, a Figma file named
but unreachable) is reported at once and is not a question.

### Decide and record

Decide a point yourself and record it as an assumption only when all of these hold:

- it is not product direction: who the product is for, what they get, what is in or out of
  scope, a business rule, wording a user reads as a promise, or the layout of a new screen;
- it adds no spend: no paid service, plan, licence or model;
- it removes nothing that exists: no data, feature, public field, endpoint or event, or
  visible behaviour;
- you can write in one sentence how a later story undoes it, without moving data.

Anything else is a question with your proposal. A point that a repository file, an
`AGENTS.md` or an earlier decision already answers is neither: cite it. Unsure → ask.

An assumption lives in the frontmatter of the step file that decided it (`intake.md`,
`PRD.md`, `EXPERIENCE.md`, `ARCHITECTURE.md`) as `assumptions: [{id, decided, why,
reversible, accepted}]`: `reversible` is the one sentence that undoes it; `accepted` is the
date you stamp on each assumption a batch listed when the operator's close word answers that
batch. An assumption the operator changes is no longer one: record their answer as a
`decisions` row. Never write an assumption in `SPEC.md` (the build's per-epic gate blocks on
it) or in `INITIATIVE.md`; what a story needs from one is written into the story as a plain
requirement. Later steps and the gate read an accepted assumption as a binding decision.

### `INITIATIVE.md` in the instance

`INITIATIVE.md` is the state file, and every step keeps it current: it is not a protected
file in any step. The instance stops a step only for a change to `SPEC.md`, `stories.yaml`,
`epics.yaml` or `AGENTS.md` outside the step's `writes`; "every other anchor stays
protected" in a step's opening text means those files, never the state file. Its template is
`procedure/initiative-md.md`; the product step creates it when it is missing. Before a step
closes, its persona:

- sets `phase` to the chain step it reached;
- removes from `open_questions` each question this step answered, and only those: the
  answer is recorded with the question's id and a date in the step's own file (`PRD.md`,
  `EXPERIENCE.md`, `ARCHITECTURE.md`) or as a `decisions` row, and it is the operator's answer,
  a verified fact, or an assumption § Decide and record allows;
- adds what it could not close.

A step reopened by a gate `fail` does the same before it closes again. The gate does not
empty `open_questions` itself.

### A round reopened by the gate

A step reopened by a gate `fail` changes what the gate named, and nothing else:

- Build carry-overs and nits are left alone: they reach the build through `gate-result.md`.
- A statement the gate found false is corrected or deleted.
- A command is added only when the gate's text names one.
- Nothing outside the named defects changes. Every other edit is new text for the next
  round's diff review, and can open a new round.
- Another step's file stays closed. A correction it needs is a dated `decisions` row in
  `INITIATIVE.md` or an open question for that step.

---

## Step 0 — context (`0-context`)

**Skill:** `bmad-project-context` — mandatory here, whatever its menu says about `anytime`.

**Reads:** the hub repository; every member submodule under `repos/*`; each repository's
`AGENTS.md`, package manifests and CI config; `git` branch state; existing initiative
folders.

**Writes:** `CONTEXT.md` — per repository: what it is, its stack, its package manager, the
**verified** install / test / quality-gate command lines, the `AGENTS.md` rules that
constrain a dispatched agent, and its submodule path in the hub. Plus: the base branch, the
state of the initiative branch, the ids already used by neighbouring initiative folders,
and the BMAD-version comparison.

**Checks:**

- Every member a later epic will touch appears with a `workdir` path that exists in the hub.
- The command lines are copied from the repository's own documentation or scripts, not
  guessed. They are *candidates* here; step 6 is what proves them.
- `installation.version` in the hub's `_bmad/_config/manifest.yaml` equals the instance's
  `bmad_version` (the operator reads it with the `version` tool). A mismatch or a missing
  manifest is resolved before step 6: preflight does not check it, and the BMAD skills a
  dispatched agent runs are not the ones you authored for. The instance's `repo-init`
  workflow bootstraps a repository that has none. A member needs no `_bmad/` and no
  `repo-init` Run when the build's repository is the hub.
- Where the harness supports subagents: one recon subagent per submodule, each returning a
  section; the lead merges them.

**Asks nothing.** The members and workdirs come from the hub (its `repos/*` submodules and any
member list its `AGENTS.md` names, such as `repos.yaml`) and the members' `AGENTS.md`. A
member a later epic needs that is missing is a stop. The batch states the hub's BMAD version
as a fact; a difference from the instance's that the operator names is a stop.

---

## Step 1 — research (`1-intake`)

**Skill:** `bmad-deep-recon` when a fact about the market, the domain, a technology or a
competitor decides the shape; `bmad-forge-idea` when the idea itself is unproven and should
be allowed to die cheaply; **neither** when the idea is already clear — say so and move on
rather than manufacturing a research step.

**Reads:** the idea as the operator stated it; `intake.md`; `CONTEXT.md`.

**Writes:** `research/` — the recon summary or the forged-idea brief, cited. Nothing else;
requirements are step 2.

**Checks:**

- The question you are researching is written down before the research runs, and it is a
  question whose answer changes a decision.
- `bmad-deep-recon` may hand the operator a prompt to run in their own tool and then process
  the returned report — that is a legitimate branch, not a failure to research.
- Research fans out over subagents where supported; the synthesis stays with the lead.

**In the batch:** whether the idea is clear enough to write requirements for, or is dropped.
A dropped idea is recorded with `phase: 1-intake` and the reason in `decisions`;
the operator then cancels the initiative.

---

## Step 2 — requirements (`2-requirements`)

**Skill:** `bmad-prd`.

**Reads:** the idea, `CONTEXT.md`, `research/`.

**Writes:** `PRD.md` — users, business rules, scope (and what is out of it), acceptance
criteria, non-functional constraints.

**Checks:**

- Every requirement is observable. "Fast" is not a requirement; a number is.
- Out-of-scope is stated explicitly. The spec-gate step blocks a Run on a story that
  implements something the SPEC puts out of scope, so the boundary has to exist here.

**In the batch:** users, business rules, scope and acceptance, as questions: they are product
direction.

---

## Step 3 — UX (`3-ux`)

**Skill:** `bmad-ux`. **Only when UI is in scope.** No UI → `EXPERIENCE.md` as one short note
with `status: ui-out-of-scope`, `artifacts.ux: null`, a `decisions` entry recording the skip,
then step 4.

**Reads:** `PRD.md`.

**Writes:** `DESIGN.md` (how the product looks), `EXPERIENCE.md` (how it behaves) and
`mockups/` — committed under the initiative folder, one file per screen, named by the story
id it serves (`mockups/{story_id}-*.html`).

**Checks:**

- Figma named but the connector unreachable → **stop and ask for it.** Never reconstruct a
  Figma design from a screenshot or a description: an invented mockup becomes the
  requirement without anyone deciding it did.
- No connector and no Figma file → HTML mockups, the default.
- Every mockup is referenced from the story that implements it, by path, in the story's
  `description`. A dispatched agent sees the repository and the project context only.
- The mockups are committed. An attachment in a chat does not reach the agent.

**In the batch:** the mockups of every new screen, as questions, or UI out of scope. A UX
detail on an existing screen may be an assumption.

---

## Step 4 — architecture (`4-architecture`)

**Skill:** `bmad-architecture`.

**Reads:** `PRD.md`, `DESIGN.md` and `EXPERIENCE.md`, `CONTEXT.md` (brownfield: the
architecture ratifies what the repositories already do).

**Writes:** `ARCHITECTURE.md` — the spine: the invariants every epic must hold, the
decisions with their trade-offs, and what is deliberately left open.

**Checks:**

- The spine is what keeps independently built epics consistent; anything no epic can
  violate does not belong in it.
- A decision that contradicts a repository's `AGENTS.md` is a conflict to raise with the
  operator, not to resolve silently.
- Validate it (the skill's own validation mode) before closing.

**In the batch:** the invariants and the trade-offs.

---

## Step 5 — breakdown (`5-breakdown`)

**Skill:** `bmad-create-epics-and-stories`.

**Reads:** `PRD.md`, `ARCHITECTURE.md`, `EXPERIENCE.md`.

**Writes:** the epics and stories directly in the hub format of the guide page
`spec-folder`: `epics.yaml` with `id`, `title`, `branch`, `spec_folder` and `workdir` per
epic, and per epic `<spec_folder>/stories.yaml`. No intermediate folder in BMAD's own shape
is written. The commands (`install`, `test`, `quality_gate`) and `SPEC.md` are step 6.

**Checks:**

- One epic maps to one member repository (one `workdir`). An epic that spans two members
  cannot carry one `install`/`test` pair and must be split.
- Epic order is execution order: an epic that depends on another comes after it.
- Every story is independently verifiable by a command that exists.
- Story ids are planned to be unique and prefix-free across the epic.

**In the batch:** the epic boundaries and the story list.

---

## Step 6 — projection (`6-projection`)

**Skills:** `bmad-spec` once per epic for the `SPEC.md` distillation; the checks on
step 5's `epics.yaml` and `stories.yaml` are done by hand against the guide page
`spec-folder`.

**Reads:** everything above.

**Writes:** per epic `<spec_folder>/SPEC.md`; the `install`, `test` and `quality_gate`
commands in `epics.yaml`; corrections to `epics.yaml` and `stories.yaml` the checks below
call for; `commands_verified` in `INITIATIVE.md`.

### Order of work

1. Check that each `spec_folder` step 5 chose is a bare folder name, no repeated path.
2. Per epic: `bmad-spec` over that epic's slice of `PRD.md` + `ARCHITECTURE.md`
   (+ `EXPERIENCE.md`) → `SPEC.md`.
3. Execute every command; record every run; only then add it to `epics.yaml`, which is
   final after that.
4. Check `epics.yaml`, `SPEC.md` and `stories.yaml` against the checks below.
5. Delete any pre-authored file under `<spec_folder>/stories/`.

### Checks on `epics.yaml`

- Top level is a YAML **list**.
- `id`, `title`, `branch`, `spec_folder` on every entry; `workdir` on every entry (hub).
- Ids are quoted strings, unique, prefix-free (`"1"` + `"1-a"` is refused; `"1"` + `"10"`
  is fine).
- `branch` is the build's initiative branch, `feat/{slug}`, on every entry.
- `install`, `test`, `quality_gate` are **full** command strings, `cd` included, relative to
  the hub root. An omitted one plans `skipped · no command` — never an error, never green.
- The package's build, `templates/initiative-3-build-auto.yaml`, does not stop after an epic: an epic's
  `done_checkpoint` is not read. A story's `done_checkpoint: true` still stops after that
  story.

### Checks on `SPEC.md`

- Frontmatter `id`, `title`, `capabilities`; a title heading; a `## Capabilities` section of
  `CAP-n` entries, each with an observable **success** criterion — a command wherever one
  exists.
- No `TBD`, `TODO`, `FIXME`, `???`, no placeholder left from a template, no unresolved
  `open_questions:` or `assumptions:`. The spec-gate step blocks the Run on each of these.
- No capability contradicted by a story's scope.

### Checks on `stories.yaml`

- Top level is a YAML list; `id`, `title`, `description` on every entry.
- The `description` is the complete requirement: the dispatched agent gets it, `SPEC.md`
  and the project context, nothing else. It admits exactly one implementation.
- Ids quoted, unique, prefix-free — the story's file is found by the glob `{id}-*.md`.
- **Contract level, not code level.** A story names the behaviour, the contract it touches
  (fields, endpoints, events, keys and their source) and its acceptance criteria, each with
  the name of the test that proves it. It does not cite file line numbers, list existing test
  cases one by one, or name private helpers: those are decided by the build story and checked
  by its code review. Every such detail is one more place for the text and the code to
  disagree at the gate.
- A command a story names runs from the member's root, where the dispatched agent stands:
  `pnpm test -- stats`, never `cd repos/<member> && pnpm test -- stats`. The
  `cd repos/<member> &&` prefix belongs only to `epics.yaml`, whose commands run from the hub
  root.
- Walk every acceptance criterion and constraint of `PRD.md` and `ARCHITECTURE.md` and name where it landed
  (a story id and criterion number, or a `SPEC.md` capability). Each one dropped on purpose
  is a `decisions` row with its reason.
- `spec_checkpoint: true` where a human reviews the planned story before implementation; on
  a new repository's first story it is worth keeping. `done_checkpoint: true` where one
  reviews the result, mid-epic only. Never on an epic's last story: there it parks after the
  story's commit, before the epic's e2e, retro and push, and the pull request after the build
  is the real review. `invoke_dev_with` for a per-story instruction that does not belong in the
  requirement.
- **No `stories/` directory.** The dev loop writes `stories/{id}-*.md` itself and treats a
  file with frontmatter `status: done` as finished. A pre-authored `{id}-{slug}.md` without
  that frontmatter is matched by the glob and halts the loop on every story.

### Command verification

The rule: **no command lands in `epics.yaml` that has not exited 0 in its own `workdir`
during this step.**

1. The spec Run's checkout of the hub has its submodules initialised; work there.
2. Per epic, from the hub root, run the exact string: `install`, then `test`, then
   `quality_gate`. Order matters — `test` without `install` proves nothing about a fresh
   clone, which is what the build gets.
3. Append one `commands_verified` entry per run: `{epic, kind, workdir, command, exit,
   seconds, at}`, plus `verified_in: scratch` for a run in a scratch copy (below).
4. Exit non-zero → **blocker.** Fix the command or the repository, re-run, land only the
   green string. Do not land it with a caveat; do not drop the field so the row plans
   `skipped`. The one exception is the first epic of a member with nothing to run yet
   (below).
5. The string that ran is the string that lands. Tidying a command after verifying it
   un-verifies it.
6. A deliberate omission is a `decisions` entry with its reason, not a silent gap. The first
   epic of a member with nothing to run yet is not an omission (below).
7. Where subagents are supported: one per workdir, in parallel, each returning exit codes
   and durations; otherwise sequential.
8. Run every command an acceptance criterion names once where its claim holds and once
   where it does not. It must pass the first and fail the second: a command that cannot fail
   proves nothing. Prefer the repository's own scripts (its test runner, filtered to the
   test) over a one-line program per criterion.
9. Before the step closes, `git -C <workdir> status --porcelain` prints nothing for each
   member: a verification run leaves nothing behind in a member, and the spec step writes
   only the initiative folder.

### A member with nothing to run yet

A member with no code yet (a new repository, or one its first epic scaffolds) has no
`install`, `test` or `quality_gate` that can exit 0 before the build. This is the one
exception to items 4 and 6 above, to the `epics.yaml` blocking class of step 7 and to step 7
section 5:

1. Build the scaffold the first epic will create in a scratch copy that mirrors the hub's
   paths (`repos/<member>` at the same place), run the later epics' commands there, and
   record each run in `commands_verified` with `verified_in: scratch`.
2. The member's first epic carries no `install`, `test` or `quality_gate`. This is the
   stated pattern: it needs no `decisions` entry and no operator waiver, and it is not a gate
   defect.
3. Every later epic on that member carries all three, each verified in the scratch copy.
4. The first epic's last story commits everything the next epic's `install` needs (the
   manifests, the lockfile, the scripts the commands call), and its acceptance criteria say
   so. It carries no `done_checkpoint`.
5. Each story of the first epic proves itself with its own acceptance criteria: no epic
   `test` row runs after it.

**In the batch:** every command green and recorded, and the epic/story list in its final shape.

---

## Step 7 — the gate (`7-gate`)

**Skills:** `bmad-review`, then the instance's preflight.

**Reads:** the projected files; `INITIATIVE.md`.

**Writes:** `gate-result.md`; `gate: {verdict, checked_at}` and `phase: ready` on PASS in
`INITIATIVE.md`.

### 1. Review

**Which round this is.** Count the earlier gate rounds on the initiative branch:
`git log --format=%H --grep="spec gate result" HEAD`. No earlier commit → this is the first
round. Otherwise the newest one is the *last gate commit*, and its `gate-result.md`
(`git show <last gate commit>:<initiative folder>/<slug>/gate-result.md`) holds the defects
the last round named. Everything here reads the local branch; a gate session cannot fetch and
does not need to.

**First round: full review.** `bmad-review` over every `SPEC.md` and `stories.yaml`, and every
`assumptions:` entry of the step files (§ Decide and record). At least
the adversarial, edge-case and verification-gap lenses; one subagent per lens where
supported.

**Later rounds: delta review.** The text the last round accepted is not reviewed again.
1. *Closure check* (one subagent): each defect the last round named is closed, by the diff
   `git diff <last gate commit> HEAD -- <initiative folder>/<slug>/` or by an operator
   decision. An unclosed defect keeps its class.
2. *Diff review* (one subagent, all lenses): only the changed hunks of that diff, plus any
   other place in the projected files that names an identifier the diff added, renamed or
   removed (a story id, field, key, endpoint, event or command). An assumption's
   conditions are reviewed again only when the diff adds or changes it.
3. A later round fails only on a defect the last round named that is still open in a
   blocking class, or on a finding in a blocking class inside the diff review's scope. A
   finding in a blocking class outside that scope is a *late finding* (section 6).

**Blocking classes.** Only these block the gate:
- data loss or corruption;
- a wrong or missing contract between epics or members (a field, key, endpoint or event one
  side writes and the other reads differently, or a value with no stated source);
- security (authentication, authorisation, secrets, injection);
- a plan that will not run: an `epics.yaml` field the template reads is missing or wrong, a
  preflight `fail`, a `plan_error`;
- a command in `epics.yaml` without a green `commands_verified` record (a
  `verified_in: scratch` record counts; the first epic of a member with nothing to run yet
  carries no command and is not a defect, step 6);
- an open question, `TBD` or placeholder left in a projected file;
- an assumption without `accepted` (it counts as an open question, in every round), one that
  records a point the operator must decide (§ Decide and record), or one that contradicts a
  spec file.

Every other finding that changes behaviour or could mislead a build agent (ordering,
misleading wording, an edge case inside one epic, test choice, which assertions an existing
test keeps) is a **build carry-over**: `gate-result.md` lists it under `## Build carry-overs`
with the story id, one numbered acceptance criterion and the name of the test that proves
it, written as the complete text to paste into the story. A command in that text is one the
gate ran first.

A finding that changes no behaviour and misleads no build agent is a **nit**: it goes under
`## Nits` in `gate-result.md` with its story id, for the build story's own review.

Carry-overs and nits never fail a round, and no step copies them into `stories.yaml`:
`gate-result.md` is how they reach the build, whose `plan` row applies to each story what
that file lists under the story's id. Each round's `gate-result.md` repeats, unchanged, the
carry-overs and nits of the last gate commit's file, so the file that passes lists them all.

A reviewer that runs a command runs it in a scratch copy of the member, never in
`repos/*` itself.

Run every reviewer subagent in the foreground, never in the background, and wait for each to
return before the next turn. Write `gate-result.md` last, only after every reviewer has
returned. If a reviewer did not return, write `status: blocked` naming it, never a verdict: a
reviewer killed at a wait limit leaves no findings, and an old verdict would be read in their
place.

### 2. Discover the template

The build is the `build` entry of the initiative's frozen sequence: the package's
`templates/initiative-3-build-auto.yaml`, installed as `<package name>.initiative-3-build-auto`,
unless the package was changed. Its `inputs` are the authoritative input list. **Never
hardcode a version.**

**Without an instance token** (a spec Run's agents hold none; the instance has one operator
token and it is never handed to an agent): sections 3–4 do not run in this step and are not
a gate defect. The instance preflights the build itself when the gate passes, before the
build starts, and a preflight failure parks the build advance for the operator. The gate
still checks, from the template file it can read (the package's own
`package/templates/initiative-3-build-auto.yaml` in this checkout of the hub; a shipped build
is `/app/templates/{name}.yaml` in the instance), that `epics.yaml` carries every field the template reads and that the projection
recorded the template name.

### 3. Preflight with the real inputs

With a token only: `POST /api/v1/runs/preflight` with `template_name`, the discovered
`template_version`, `project_id`, `repository_id` (the hub), `base_branch`, `inputs`
(`branch`, `initiative_folder`, plus whatever `inputs` declared), `harness`, `model`,
`budget_usd`. Every field is optional there and a missing one makes its checks `skip` — so a
preflight run with placeholder inputs is not a gate.

### 4. Read the answer

- `lines[]` — resolve **every** `fail`; each carries a `fix`.
- `plan_error` — names the template and the line that refused. A projection defect: back to
  step 6.
- `rows[]` — one frame per epic in list order, one per story; every setup / verify / gate row
  carrying its command. A row reading `skipped · no command` where you wrote a command means
  the field never reached the planner.
- `start_allowed`, `queue_note` — true, or a note that explains only a queue wait.
- `conflict_consent_required` — if true, record it; a human has to give the consent.

### 5. Cross-check the records

Every `install`/`test`/`quality_gate` string in `epics.yaml` has a `commands_verified` entry
with `exit: 0`, run in the hub checkout or, for a member with nothing to run yet, with
`verified_in: scratch` (step 6). A command without one fails the gate even if preflight is clean — preflight
proves the file plans, not that the commands work.

When the tech step did not write `INITIATIVE.md`, the `commands_verified` records in
`ARCHITECTURE.md` count as the records: same fields, same rule, every string equal to the one
in `epics.yaml`. The missing `INITIATIVE.md` entries are then not a gate defect.

### 6. Verdict

PASS requires all of: zero `fail` lines; `rows[]` the intended shape; every command
verified green; no defect that fails the round (section 1); `open_questions: []`;
`start_allowed` true. Carry-overs and nits never block; an accepted assumption is resolved.
When preflight could not run (no instance token, see section 2), the preflight conditions are
replaced by the template-file check of section 2.

**Round limit.** When the three rounds before this one failed (counting only rounds after
the last `gate-result.md` that quotes an operator decision) and this round would fail too, do
not write `fail`. Write `status: blocked` and, in the body: the round count, the defects still
open in a blocking class, the carry-overs, and these choices for the operator: **continue**
(three more rounds), **split** (name the epics that would move to a new initiative),
**waive** one named area (see Operator waiver), or **pass** with the open defects listed as
carry-overs in `gate-result.md` (each build story's `plan` row reads that file and applies
what it lists under the story's id). Say plainly what **pass** costs: per carry-over, name
what the build agent will do without it. The Run parks for the operator. Their answer comes back
to this step: quote it with its date in `gate-result.md` and write the verdict it gives
(`pass`, or `fail` with the owners). Only the operator's answer decides; an agent never picks
a choice on its own.

**Late finding.** A later round's late finding (section 1) never fails the round. When the
round would otherwise pass, write `status: blocked` with each late finding, its class and its
story at the top of the body, and two choices for the operator: **fail** with the owners (the
fix is the next round's diff) or **pass** with the finding as a carry-over. When the round
fails anyway, list the late findings as defects of their owners, so the next round reviews
their fix as its diff. The operator's answer comes back as for the round limit.

**Operator waiver.** A `decisions` row in `INITIATIVE.md` dated and attributed to the operator
may waive one named area: findings in that area that are each recorded as a numbered
acceptance criterion with a named test in a named build story are build-story scope, not gate
blockers. The waiver never covers data loss, a wrong contract between epics, or security;
those still block. The gate checks that every finding it waives maps to one such criterion
and test, and names the waived findings in `gate-result.md`. Only the operator grants a
waiver; an agent never writes one on its own judgment.

On PASS write `gate: {verdict: PASS, checked_at: <ISO 8601 UTC>}` and `phase: ready` in
`INITIATIVE.md`. Anything less is `FAIL` with the defects named and `phase` moved back to the
step that owns each one. A PASS older than the last edit to the projected files is stale:
re-run this step.
