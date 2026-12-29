# The default initiative package

An initiative package is the procedure an initiative walks: one folder of your hub repository
that holds `package.yaml` and the workflow templates it names. This one ships with every
release of the orchestrator, and every file in it is yours to edit. It runs three workflows,
one Run each, all three installed from this folder by one `install_package`:

1. **spec** (`templates/initiative-1-spec.yaml`): four conversations with you, each with its
   own persona, then a gate. Each conversation writes its files in the initiative folder on the
   branch `spec/<slug>` of the hub; the orchestrator commits and pushes after each one closes.
2. **merge** (`templates/initiative-2-merge.yaml`): once the gate passes, `spec/<slug>` is
   merged into the hub's default branch and deleted.
3. **build** (`templates/initiative-3-build-auto.yaml`): started by the orchestrator after the
   merge, on the branch `feat/<slug>` of the hub and of every member it touches. Every epic of
   the initiative, each story in three agent sessions (plan, implement, review). It does not
   stop after an epic; a blocked agent, a failed verify or a rejected retrospective still stops
   it. A compare link for the branch is the last step.

The format is the instance guide page `initiatives/package`; driving an initiative from your
own coding agent is the guide page `initiatives/drive`.

## Files

| Path | What it is |
| --- | --- |
| `package.yaml` | the package's name, its sequence (the three templates below, by path), the gate words and the map from step-file words to initiative status |
| `templates/initiative-1-spec.yaml` | the spec workflow: `intake`, `product`, `ux` and `tech` conversations, each committed and pushed on `spec/<slug>`, then the `gate` agent row (the initiative's gate) and a last push |
| `templates/initiative-2-merge.yaml` | the merge workflow, with no agent: one `run:` check (`spec/<slug>` exists on the origin and changed only its initiative folder, then a `git merge-tree` trial that only reports), the merge, the push (one sync-first retry), the deletion of `spec/<slug>`. A conflict inside the folder stops the merge row, which opens a session with you |
| `templates/initiative-3-build-auto.yaml` | the build: the rows of the image's `staged-initiative-hub`, without the stop after an epic, and one compare link after the last epic |
| `procedure/chain.md` | the chain, step by step: what each step reads, writes and checks, and what closes it; every conversation row names it as its `skill` |
| `procedure/spec.md` | the procedure as a whole, from idea to a folder the build reads |
| `procedure/initiative-md.md` | the template and contract of `INITIATIVE.md`, the initiative's state file |
| `agents/intake-router.md` | the `intake` conversation: sorts what you bring into one initiative and writes `intake.md` |
| `agents/product-lead.md` | the `product` conversation: chain steps 0 to 2, closes on `PRD.md` |
| `agents/ux-designer.md` | the `ux` conversation: chain step 3, closes on `EXPERIENCE.md`, or on a one-line note when there is no UI |
| `agents/tech-lead.md` | the `tech` conversation: chain steps 4 to 6, writes `epics.yaml`, `SPEC.md`, `stories.yaml`, closes on `ARCHITECTURE.md` |

A step session reads the procedure and persona files from the Run's own checkout of your hub,
by the path the template names. The templates name `package/procedure/chain.md` and
`package/agents/<persona>.md`, so the folder must sit at `package/` in the hub. The personas
stay inside the package folder on purpose: a hub that has its own `agents/` folder keeps it,
and nothing here collides with it. To keep the personas in the hub's `agents/` instead, move
the four files there and change the four `persona:` lines of `templates/initiative-1-spec.yaml`
to `agents/<persona>.md`.

## What the build needs on the instance

The build's own skills — `staged-plan`, `staged-implement`, `staged-review`, `spec-gate` and
`senior-consult` — ship in the image and are installed into the harness home at every backend
start. The two BMAD skills its end-of-epic steps call, `bmad-qa-generate-e2e-tests` and
`bmad-retrospective`, come with the BMAD method, which the instance's setup step installs:
`./install.sh` runs it (INSTALL.md §2a), a compose-only platform runs it by hand (§2b step 7).
Run it before the first build; `GET /api/v1/version` reports `bmad_installed`.

## What to customise

- **The name (required).** `name: acme` in `package.yaml` becomes your own short name. That is
  the one edit an install needs. The templates are then stored as `<name>.initiative-1-spec`,
  `<name>.initiative-2-merge` and `<name>.initiative-3-build-auto`. Two projects may install
  packages of the same name only from the same repository and folder.
- **The personas.** Each persona reads the hub's `AGENTS.md` and `README.md` for product facts.
  Point them at your own product context, decision record or design system by adding a line
  to their "Read first" list.
- **The prompts.** The `prompts.open` text of each conversation row is what the persona hears
  first. Keep every `prompts.close` sentence that names `.orchestrator/session/reply.md`,
  `.orchestrator/session/close` and `{attempt_id}`: without them the operator sees empty
  replies and no step can close.
- **The gate words and the status map.** `pass`, `fail` and the step-file words (`final`,
  `accepted`, `ui-out-of-scope`, `blocked`) are read by `package.yaml`; change both sides
  together. The gate is the one `spec-gate` row of the package's interactive templates (the
  spec workflow's `gate` row), and it must list every gate word. The build's per-epic
  `spec-gate` row is the build's own check and is not counted.
- **The build.** Edit `templates/initiative-3-build-auto.yaml` like any template (guide page
  `workflows/customize`), or name a shipped template in the `build` entry instead of a path:
  `staged-initiative-hub` is the same build with a stop after every epic whose
  `done_checkpoint` is true. A new initiative runs a path at the version the last install stored,
  and a shipped name at the instance's latest version of it.

## Install

The hub must be a registered Repository of the Project, with its submodules under `repos/*`
pointing at the member repositories, and the instance's `GITHUB_TOKEN` able to clone and push
all of them.

1. Copy this folder into the hub as `package/`, set the name, commit, and push to the default
   branch. From a machine with Docker and the image:

   ```bash
   docker run --rm ghcr.io/rebecamurillo/ai-orchestrator/backend-api:<release> kit bootstrap \
     | tar x --strip-components=1 -C <hub> ai-orchestrator/package
   ```

   From an installed deploy folder: `cp -R ai-orchestrator/package <hub>/package`.
2. Install it on the Project, with the MCP tool `install_package` (or
   `PUT /api/v1/projects/{id}/package`):

   ```json
   { "repository_id": "<the hub's Repository id>", "path": "package", "ref": "main" }
   ```

   `ref` is a branch of the hub's remote. Install reads the files at that branch's commit and
   stores them all or none, each as the next version of its name; a refusal names each file
   and reason. A change to this folder reaches the Project only after it is pushed and
   installed again, and an initiative keeps the sequence and the versions it was created with.
3. Set the Project's run defaults with `set_run_defaults` (or
   `PUT /api/v1/projects/{id}/run-defaults`), all five keys together:
   - `default_budget_usd` — the budget of each Run of an initiative, your number; your agent
     carries it unchanged and never invents or raises it. Set it before the first initiative:
     the spec Run takes it too, and without one the build is not created (the initiative waits
     after the merge as `no project budget`).
   - `default_model` — the model of the spec conversations and the gate, and the build's
     `model`, `plan_model` and `review_model`. Left blank, those rows run on the harness's own
     default model, which a gateway install may not route.
   - `default_harness` — `claude`, `codex` or `local`.
   - `default_senior_model` — the model a blocked build agent consults before you are asked;
     `null` leaves every stop to you.
   - `default_autonomy` — what your own agent may answer for you during the build.
4. Create an initiative with `create_initiative` (`{project_id, name, first_message}`), or
   from the web UI, and answer the conversations: on the initiative's page, or through your
   own agent with `wait_initiative`, `get_session` and `post_session_message`.

## Closing a step

Each conversation ends on one numbered batch: its questions with the persona's proposals, then
what it decided for you. One reply in your own words answers it and closes the step: "ok", in
any language, accepts it all. The persona confirms in one line, sets the step file's done word
and writes `.orchestrator/session/close`. A message that begins with `[the operator's agent] `
is your own agent speaking for you over MCP: its close word counts as yours, and the
confirmation says your agent closed it.

| Step | File | Closes on |
| --- | --- | --- |
| intake | `intake.md` | `final` |
| product | `PRD.md` | `final` |
| ux | `EXPERIENCE.md` | `final` or `ui-out-of-scope` |
| tech | `ARCHITECTURE.md` | `accepted` |

The gate writes `gate-result.md` with `status: pass` or `fail`, and for `fail` the `owners`
whose steps open again in the next round.

## Upgrades

This folder in the release is a reference copy: an upgrade replaces the copy in the deploy
folder and never touches the one in your hub. To take a newer version, compare the two, carry
over what you want, push and install again. Until then the Project keeps running the templates
it installed, and an initiative created before the new install keeps the versions it froze.

An installed merge template whose agent row tells the agent to `git fetch`, or that runs a
trial merge in an agent session, parks every merge Run on `blocked`: an agent holds no git
credential. Take the current `templates/initiative-2-merge.yaml`, which has no agent row.
