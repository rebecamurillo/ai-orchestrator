---
name: ai-orchestrator-mvp
type: architecture-spine
purpose: build-substrate
altitude: feature
paradigm: 'clean architecture (ports & adapters) per component; durable interpreter over a materialised plan'
scope: 'ai-orchestrator MVP — web-client (Astro), backend-api (FastAPI + DBOS walker + harnesses), harness setup scripts, docker compose; governs the epics built from mvp/prd.md'
status: final
created: '2026-09-02'
updated: '2026-11-01'
binds: [FR-1, FR-2, FR-3, FR-4, FR-5, FR-6, FR-7, FR-8, FR-9, FR-10, FR-11, FR-12, FR-13, FR-14, FR-15, FR-16, FR-17, FR-18, FR-19, FR-20, FR-21, FR-22, FR-23, FR-24, FR-25, FR-26, FR-27, FR-28, FR-29, FR-30, FR-31, FR-32, FR-33, FR-34, NFR-1, NFR-2, NFR-3, NFR-4, NFR-5, NFR-6, NFR-7, NFR-8, NFR-9]
sources:
  - ../prd.md (updated 2026-09-02 to this spine; its addendum §I fed the 2026-09-02 spine update; its 2026-09-15 §8 record fed the 2026-09-15 ratification)
  - ../../mvp-feedback/sprint-change-proposal-2026-09-14.md (§5 deltas, operator-approved; ratified here 2026-09-15)
  - ../implementation-artifacts/post-mortem-2026-09-19.md (proposals A and D; ratified here 2026-09-23 as the multi-repository dependency partition, `after_run_ids` fan-in and `git.merge`/`merge_conflict` mechanisms — the fan-in Initiative dispatch endpoint proposals A and D also produced was removed, Operator decision 2026-09-30)
  - ../specs/spec-senior-unblock/SPEC.md (ratified here 2026-11-01)
  - ../addendum.md
  - ../template-dsl-draft.md
  - ../../v1-dev-loop-2026-08-26/architecture-v1.md
  - ../../../../GUIDELINES.md
  - research/dbos.md
  - research/tracing.md
  - research/frontend.md
  - research/backend.md
  - research/spend.md
companions:
  - prd-deltas.md
  - deliverables/AGENTS.md, deliverables/web-client/AGENTS.md, deliverables/backend-api/AGENTS.md
  - deliverables/scripts/harness/{_common,claude,codex,opencode}.sh, deliverables/.env.example
  - deliverables/solution-design.html
---

# Architecture Spine — ai-orchestrator-mvp

`[ADOPTED]` marks a decision the PRD, the user, or verified reality had already settled; unmarked ADs bind equally.

## Design Paradigm

**Clean architecture (ports & adapters)** in each deployable, and **one durable interpreter over a materialised plan** as the runtime model: a Run is planned entirely at start into `step_run` rows, then walked by a durable engine that executes one row at a time and parks for humans.

| Layer | backend-api directory | May import |
| --- | --- | --- |
| domain | `src/orchestrator/domain/` — entities, value objects, status machines, port protocols | stdlib (no `os`, `shutil`, `subprocess`), pydantic |
| application | `src/orchestrator/application/` — use cases, step kinds, template validator/planner, routing and budget rules | domain |
| api | `src/orchestrator/api/` — FastAPI routers per feature, request/response schemas, bearer dependency | application, domain |
| infrastructure | `src/orchestrator/infrastructure/` — DBOS engine adapter + walker, SQLAlchemy repositories, git, workspace, process runner, harness adapters, gateway, tracing, crypto, settings | application, domain |
| composition root | `src/orchestrator/main.py` — wires adapters into ports, launches DBOS + uvicorn | everything |

web-client is an **Astro multi-page app with React islands** acting as the browser's only origin (backend-for-frontend): pages, Actions and a proxy route call backend-api server-side; islands never hold a backend credential.

## Invariants & Rules

```mermaid
graph LR
  main[main.py composition root] --> api
  main --> infra[infrastructure]
  api --> application
  infra --> application
  application --> domain
  web[web-client] -->|HTTP JSON, Bearer token| api
```

### AD-1 — Two deployables, one browser-facing origin [ADOPTED] *(amended 2026-11-11, initiative orchestrator-instance-guide)*

- **Binds:** all
- **Prevents:** islands calling backend-api directly, CORS, cookies on the API, two auth surfaces
- **Rule:** The deployables are `web-client` and `backend-api` (the orchestrator process and the harness CLIs share the backend-api container). The browser talks only to web-client. web-client's server side is the only caller of backend-api and always sends `Authorization: Bearer $ORCHESTRATOR_TOKEN`; `src/api/server.ts` (server-only, reads `astro:env/server`) and `src/api/client.ts` (browser, base `/api/`) are the only modules that call `fetch`; the proxy route `src/pages/api/[...path].ts` and Actions import `server.ts`.
  - **What backend-api exposes:**
    - `/api/v1/*`;
    - `/mcp`;
    - `/openapi.json`;
    - `/healthz`;
    - and these three, which are read-only and need no bearer:
      - `/llms.txt` (text/plain);
      - `/guide/{id:path}.md` (text/markdown);
      - `/schemas/{name}.json` (JSON).
  - **The rest of AD-1 still applies.** There are no cookies and no CORS headers, and every other route answers JSON.
  - **Where the open routes read from.** They read only the guide build the image ships, `guide-build/` beside `VERSION`, located relative to the package the way `VERSION` is (`/app/guide-build` in the image). They take no `Settings` dependency and no repository port. The release they report is the app's own version.
  - **The guard.** A structural test fails if an open route's dependencies include `Settings`, a unit of work or any port.
  - Enforced by eslint `no-restricted-globals`/`no-restricted-imports` on `src/islands/**`, `src/stores/**`, `src/components/**`.
- **Amendment** *(2026-12-21, initiative orchestrator-garden-dashboard)***:** A third deployable, Garden (`dashboard/`), is its own browser-facing origin. Its server side is a second caller of backend-api and calls exactly `GET /healthz`, `GET /api/v1/overview` with the instance's `ORCHESTRATOR_READ_TOKEN`, and at registration `GET /api/v1/ping` with the token offered; one server-only module of Garden calls `fetch`, and its islands, stores and components never hold an instance token. The instance stays unaware of Garden.

### AD-2 — Dependency direction inside backend-api

- **Binds:** backend-api, every epic
- **Prevents:** DBOS, SQLAlchemy, FastAPI, filesystem or subprocess idioms leaking into use cases; untestable rules
- **Rule:** Imports follow the diagram above and nothing else. `domain/` and `application/` import neither `fastapi`, `sqlalchemy`, `dbos`, `subprocess`, `os`, `shutil`, `httpx`, `langfuse` nor `git`; all I/O goes through the ports in AD-14. Enforced by `import-linter` layer + forbidden contracts in `pyproject.toml`; CI fails on violation.

### AD-3 — The contract is owned by backend-api and generated into web-client

- **Binds:** FR-1..FR-29 (every endpoint), web-client `src/api/`
- **Prevents:** hand-written TypeScript twins drifting from Pydantic
- **Rule:** Pydantic schemas in `api/schemas/` are the single source. `make openapi` exports `contracts/openapi.json`; web-client generates `src/api/schema.d.ts` with `openapi-typescript` and calls through `openapi-fetch`. CI regenerates both files and fails on `git diff --exit-code`; no TypeScript type for an API payload is written by hand.

### AD-4 — One secret token, two carriers [ADOPTED]

- **Binds:** FR-1, NFR-3
- **Prevents:** a second user model, roles, session tables
- **Rule:** `ORCHESTRATOR_TOKEN` (instance env) is the only credential. backend-api authenticates every `/api/v1/*` request by constant-time comparison of the bearer. web-client's `POST /login` compares the same token and sets a signed, HttpOnly session cookie `orch_session` (30 days, signing key `ORCHESTRATOR_SESSION_SECRET`); Astro middleware redirects unauthenticated page loads to `/login`.
- **Amendment** *(2026-12-21, initiative orchestrator-garden-dashboard)***:** `ORCHESTRATOR_READ_TOKEN`, optional and blank by default (blank accepts nothing; equal to `ORCHESTRATOR_TOKEN` refuses start-up), is a second bearer that `require_bearer` accepts only on the operations `READ_TOKEN_OPERATIONS` lists (today `read_overview_api_v1_overview_get`); on any other operation it is refused 403 `refusal-read-only-token`. It is never a login: `/mcp` and web-client's `POST /login` compare `ORCHESTRATOR_TOKEN` only. `ORCHESTRATOR_TOKEN` stays the only credential that can change anything.

### AD-5 — Credentials come from the instance env and stop at the process that needs them [ADOPTED]

- **Binds:** FR-2, FR-11, FR-14, FR-26, NFR-3, PRD §11 privacy
- **Prevents:** tokens in the DB, tokens in agent environments, per-repo credential code
- **Rule:** `GITHUB_TOKEN`, `LITELLM_API_KEY`, `LITELLM_SPEND_KEY`, `LANGFUSE_PUBLIC_KEY/SECRET_KEY`, `ORCHESTRATOR_*` are read once by `infrastructure/settings.py` (pydantic-settings) and nowhere else. Git commands receive `GITHUB_TOKEN` per command via `GIT_ASKPASS`. A harness process receives exactly the `HARNESS_ENV_CONTRACT` (AD-10): gateway URL and `LITELLM_API_KEY`, Langfuse keys and trace env, the Run identifiers, the Project's env vars, and content-logging switches (`OTEL_LOG_USER_PROMPTS`, Codex `log_user_prompt`, plugin equivalents) only when `project.log_prompt_content` is true; never `GITHUB_TOKEN`, never `LITELLM_SPEND_KEY` (the spend-reading key, used only by `infrastructure/gateway/`), never the orchestrator's own env. `LITELLM_API_KEY` is a LiteLLM virtual key of `key_type: llm_api` (model routes only); `LITELLM_SPEND_KEY` is the master key or a `proxy_admin` / `proxy_admin_viewer` key, because `/spend/logs/v2` is row-scoped to the caller's own user otherwise. Project env vars are stored Fernet-encrypted (`ORCHESTRATOR_SECRET_KEY`) and returned masked.
- **Amendment** *(ratified 2026-11-01, senior unblock)***:** A Project's chat bot token is a Fernet-encrypted field of `project_channel` (AD-25), not a Project env var, so it can never reach `env_for(attempt)`, and it is never returned. `ORCHESTRATOR_TOKEN` stays the only login.
- **Amendment** *(issue workflows, 2026-12-25; pending the Operator's ratification)***:** `GITHUB_TOKEN` is also the bearer of the new `GitHub` port's REST adapter (`infrastructure/github/rest.py`), built once in the composition root and handed to the step kinds `issue.read`, `pr.open` and `pr.merge` through `StepPorts.github` — read issues, open and update pull requests, read check runs and commit statuses, merge, delete the merged head branch. The token lives in that adapter's request headers only: never in a `GitHubError`, a step log, a park reason or a log event. A harness and a `run:` row still never receive it; what a Run asks GitHub is an engine step kind for that reason. The `initiative_pr_check` job's `PullRequests` adapter (AD-37) is unchanged.

### AD-6 — The durable engine is a port; identifiers are opaque

- **Binds:** FR-12, FR-13, FR-25, NFR-1
- **Prevents:** DBOS tables, ids, or decorators appearing outside `infrastructure/dbos/`; an engine swap touching use cases
- **Rule:** `domain/ports/engine.py` declares `WorkflowEngine` with exactly: `enqueue(run_id, partition_key)`, `signal(run_id, Signal)`, `cancel(run_id)`, `list_queue() -> [QueueEntry{run_id, engine_state ∈ {enqueued, pending}, position: int | None, enqueued_at}]`, `attempt_record(engine_ref) -> EngineRecord | None`, `schedule(name, cron, job)`. `run.engine_ref` and `attempt.engine_ref` are JSON written and read only by the adapter. The adapter is replay-safe: every side effect inside an engine step, side-effecting steps declared with engine retries off (the engine never re-executes on its own), list files read once per Run, no wall-clock branching outside steps; `application_version` is the pinned `DBOS_APPLICATION_VERSION`, bumped deliberately when the walker's step sequence changes, after draining active Runs.
- **Amendment** *(2026-11-02, lead review of stories 2-3 and 2-5, within AD-23)***:** The port gains a seventh method, `enqueue_session_turn(run_id, attempt_id)`, for AD-23's turn workflow. `DBOS_APPLICATION_VERSION` is bumped deliberately when the step sequence of the walker or of the session turn changes.
- **Amendment** *(initiative orchestrator-initiative-steps, 2026-11-22)***:**
  - The port's method becomes `enqueue(run_id, partition_key, lane: Literal["walk", "interactive"])`. The use case derives `lane` from the planned template: `interactive` when its `type` is `interactive` (AD-15, amended) and its plan holds a `conversation` row, `walk` otherwise. The adapter reads no database.
- **Amendment** *(initiative orchestrator-initiative-steps, 2026-11-22)***:** DBOS_APPLICATION_VERSION is 2 from this release: the walk gained the stale-signal step (AD-13 amended) and the session turn the attestation check (AD-38). The walk also waits, after a resuming message, until the Run has no open session attempt (AD-23 amended, gate item 4, 2026-11-23).

### AD-7 — A Run is planned completely, purely, from the remote branch, before it is enqueued

- **Binds:** FR-8, FR-9, FR-10, FR-23, FR-25, FR-29
- **Prevents:** steps appearing mid-run, two views of "what will run", plans that change on recovery or with a later repository edit, misordered rows
- **Rule:** `plan_run(template_version, inputs, Git) -> Plan{plan_ref, rows: [PlannedRow{seq, path, kind, gate, status, reason?, with_resolved}]}` is pure. It reads every `for_each` list file and callee version through `Git.read_file(ref, path)` / `Git.list_files(ref, prefix)` at `origin/{branch}` when the branch exists, else `origin/{base}`, records that SHA as `plan_ref`, allocates every branch a Template declares a fresh name — the first ordinal `{branch}-{n}` the origin does not already hold, so two Runs of one Template never meet on one branch (`with {mode: attach}` and a `git.submodule` branch are the exceptions, below) — resolves every `{{…}}` from the entity snapshot into `with_resolved`, and expands the pinned tree into rows in traversal order with a dense integer `seq`. A `template` call is a path segment, not a row; `pause_before_item_when` / `pause_after_item_when` become rows of kind `checkpoint` (gate `human`) at `…stories[n].before` / `…stories[n].after`; a `shell` whose resolved command is empty is planned `skipped · no command` — which is what makes a per-epic command field optional: an entry that omits it plans a skipped row, never a plan-time error *(ratified 2026-09-23, hub-Run initiative workflow)*; a `checkpoint` declaring `with {when: <expression>}` whose resolved condition is falsy is planned `skipped · no checkpoint` by the same plan-time rule, so a conditional stop costs no row at run time *(ratified 2026-09-23, multi-repository initiative dispatch)*; a Story whose file is already `done` at `plan_ref` has its frame planned `skipped · already done` unless the Run input `re_review_done` is true. The `git.*` rows carry the allocated name; `plan_ref`, the list-file fallback and pre-flight's held-branch refusal keep asking the origin about the declared one, and a `git.worktree` row starts its fresh branch at the declared branch when the remote holds it and at `base_branch` otherwise, so the worktree holds the tree the plan was read from. A `git.worktree` row declaring `with {mode: attach}` is exempt from allocation: the declared branch is taken by its exact name, `Plan.branches` maps the name to itself, and the executor fetches it so the worktree attaches to that branch's current origin head — how a Run enters a repository's shared integration branch, waived in AD-14 and serialized by AD-12's partition *(ratified 2026-09-23, multi-repository initiative dispatch; post-mortem proposal D)*. A `git.submodule` row declaring `with {workdir, branch}` is exempt from allocation for the same reason and one more: that branch lives in the submodule's own repository, which the allocator — which asks the Run's origin — cannot reason about, so the name is taken exactly and resolved against the submodule's remote when the row executes, never at plan time *(ratified 2026-09-23, hub-Run initiative workflow)*. Item fields are data the Template may consume: a `for_each` entry's fields resolve into `{{item.field}}` expressions whatever they are named (`{{epic.workdir}}`, `{{epic.quality_gate}}`), the validator checks such an expression for grammar and never for the field's existence — by design, since the list file is repository content it cannot see (AD-15) — and a field an entry omits resolves empty, which the empty-command rule above turns into a skipped row rather than an error. A hub Run reads its specs from the hub: `plan_run` reads `epics.yaml`, `stories.yaml` and every callee through `Git.read_file` at the **Run's own** repository, so a member repository's content is never read at plan time and a `workdir` is a string until its step executes *(ratified 2026-09-23, hub-Run initiative workflow)*. `create_run` persists the rows as `step_run` in one transaction before `engine.enqueue`; pre-flight renders the same `plan_run` output without persisting; a plan-time error is a 422 naming template, version, line and item index. The walker executes only existing rows in `seq` order; `path` is the human key. Re-execution is a new `attempt` on the same row, never a new row. The first row of every plan is `plan.check` (path `plan`, gate deterministic): its executor re-reads every list file at the branch head and compares it with its content at `plan_ref`; a difference is `StepResult.park(plan_stale: {file})` (AD-13) — a plan is never silently executed against a changed list, and the park has a row to attach to. `label` (human name, e.g. `epic 1 · story 4-1 · build`) is computed by `plan_run` and stored on `step_run`. PRD `dev-loop` is `initiative@1 → epic@1 → story@1`; the Run input "epics file" is `{initiative_folder}/epics.yaml` (the outer list file, one entry `{id, title, branch, spec_folder, done_checkpoint?}` per epic); `epics.md` is not read. `story@1` has no checkout and is a callee only; every other shipped template is a root `create_run` accepts (`initiative`, `initiative-hub`, `epic`, `repo-init`; `initiative-hub-epic` and `initiative-hub-story` are callees like `story@1`).

### AD-8 — One writer per transition: `apply_step_result` for execution, `signal_run` for the operator

- **Binds:** FR-10, FR-13, FR-16..FR-20, NFR-2
- **Prevents:** routers, executors, the walker, adapters or the UI mutating status; double writes on park; a second status machine in the UI; a third writer for dependent Runs
- **Rule:** `run`, `step_run`, `attempt`, `gate_record` change only through repository ports, in one unit of work per use case, opened by the engine adapter for the step (`SQLAlchemyDatasource`) or by the router for a request. Two use cases own execution writes: `start_attempt(run_id, seq) -> Attempt` (row `queued → running`, new `attempt` with `n`, `started_at`, `engine_ref`; committed in its own unit of work before the executor runs) and `apply_step_result(run_id, seq, StepResult)`, which applies every completion transition and, when the row ends `done | skipped`, moves the successor row `planned → queued` in the same unit of work; the walker calls both inside the engine step that runs the row. The `agent` executor records `start_sha`, `frozen_test_files` and `pgid` through `AttemptRepository.mark_started` in its own unit of work *before* `ProcessRunner.wait`, and `end_sha`, `exit_code`, `session_id`, `usage`, `log_path` through `mark_finished` right after the harness exits, so a restart finds them (FR-12). Step executors otherwise return results and never touch status fields. A `StepResult.park` makes it write `run.status = needs_you`, `run.park_kind`, `run.park_path` and one `gate_record` together (when the row also routed to `blocked | checkpoint` and the budget rule trips, two records are written — the routed stop, then `budget` — and `park_kind = budget`); it is a logged no-op when `run.status ≠ running` (a cancelled Run absorbs late results). Any exception escaping an executor is caught by the walker inside the same step and applied as row `error` (reason `internal: {exception class}`) with `park_kind = internal`. `signal_run(run_id, Signal)` owns every operator transition on the Run and the re-queue of the target row (`run.park_path`): it validates the signal against the current status (409 otherwise), appends the `gate_record`, applies the transition, clears `park_*`, then calls `engine.signal` — except the `start` Signal and `continue` on a `dependency` park, which call `engine.enqueue` instead and leave `after_run_ids` untouched: the Run was never in the engine (AD-12); the walker on wake only reads. Recv expiry is an execution write: the walker applies it through `apply_step_result` with the reserved result `expired` (Run `failed`, reason `parked 30 days`), so its terminal fan-out has the same owner as any other; parks written outside any step (`dependency`) have no `recv` and do not expire — the queue row keeps its reason until the Operator acts. `continue` on a `checkpoint`-kind row moves it to `done`, on an `agent` row to `queued` — the only kind test outside `application/steps/`. Every Run transition appends a `gate_record`; `gate_record.event` is the `Park.kind` for machine stops, the `Signal.kind` for operator actions (the `start` Signal records as `started_by_operator`), plus `start` (execution began), `done`, `failed`, `cancelled`. A terminal transition additionally resolves the Runs whose `after_run_ids` contain this Run **and whose `engine_ref` is still null**, in the same unit of work (AD-12) — dependent resolution belongs to whichever of the two writers applied the terminal status, never to a third; fan-in makes the resolution a read of the dependent's whole predecessor list, not of this Run alone *(ratified 2026-09-23, multi-repository initiative dispatch)*. The UI renders stored tokens; the only derived token is the group status of AD-15.
- **Amendment** *(ratified 2026-11-01, senior unblock)***:** `Actor` gains `senior` (a consult's outcome, written by `apply_step_result`) and `chat` (a thread reply, written by `signal_run` with `{platform, author_id, author}` in the payload). No status token, Run or Step, is added. A consult's requeue uses the Step transition `retry` uses. `session_turn` (AD-23) writes `attempt` rows only and no status.
- **Amendment** *(2026-11-02, lead review of stories 2-3 and 2-5, within AD-23)***:** `session_turn` writes `attempt` rows only, their own `status` included, and no Run or Step status. Signals that write the Run read it under a row lock (`RunRepository.get_for_update`), as do the session message endpoint, a turn's spend write and *(Operator, 2027-01-01, issue #143)* the walker's spend write after an agent attempt.
- **Amendment** *(initiative orchestrator-initiative-steps, 2026-11-23)***:** The Step diagram gains `running --skip--> skipped`: an executor may end its own row `skipped`, applied by `apply_step_result` like any result (AD-15 amended "The round": a `conversation` row outside a non-empty `round_steps` → `skipped · not in this round`). Operator ruling, 2026-11-23.
- **Amendment** *(initiative orchestrator-initiative-steps, 2026-11-22)***:** the initiative's writers, and the advance that follows a terminal transition.
  - When a Run with `initiative_id` reaches a terminal status, the writer of that transition inserts one `initiative_advance` row in the same unit of work: `apply_step_result` for done or failed, `signal_run` for cancel. That is all it does for the initiative.
  - `advance_initiative` (AD-37) runs after the commit, as its own durable workflow. It never resolves `after_run_ids`, so it is not AD-12's dependent writer.
  - No initiative use case writes a Run or row status. A Run it creates starts at `queued` through `create_run`. A Run it stops goes through `signal_run(cancel)`.

```mermaid
stateDiagram-v2
  direction LR
  [*] --> queued: create_run / save
  queued --> running: walker starts
  queued --> needs_you: predecessor failed or cancelled (dependency)
  running --> needs_you: park
  needs_you --> running: answer / continue / retry / skip_step / skip_story / skip_epic / budget_raise / terminal_resume
  needs_you --> queued: continue on dependency (enqueued)
  needs_you --> failed: parked 30 days (recv expiry, result expired)
  running --> done: last row done or skipped
  running --> failed: baseline fail / on_fail fail
  needs_you --> cancelled: cancel
  running --> cancelled: cancel
  queued --> cancelled: cancel
```

```mermaid
stateDiagram-v2
  direction LR
  [*] --> planned: plan_run
  [*] --> skipped: no command / already done
  planned --> queued: predecessor done or skipped
  planned --> skipped: skip_story / skip_epic / cancel
  queued --> running: attempt starts
  running --> done
  running --> blocked: agent status blocked
  running --> checkpoint: checkpoint row / ready-for-dev + spec_checkpoint
  running --> error: expect miss / exit≠0 / timeout / protected path / internal
  error --> queued: template retry (bounded) / retry signal
  error --> running: continue (protected_path accept, routing resumes)
  done --> queued: on_fail redispatch (bounded)
  blocked --> queued: answer
  blocked --> done: terminal_resume
  checkpoint --> queued: continue (agent row)
  checkpoint --> done: continue (checkpoint row)
  blocked --> skipped: skip_step / skip_story
  checkpoint --> skipped: skip_step / skip_story
  error --> skipped: skip_step / skip_story
```

### AD-9 — Every step kind is one module behind one protocol; executors are pure over ports; re-execution is bounded by the pinned template

- **Binds:** FR-5, FR-9, FR-10, FR-11, FR-14, FR-15, FR-16, FR-17; GUIDELINES §8
- **Prevents:** kind-specific branches scattered through the walker, adapters or UI; silent re-enqueue
- **Rule:** `application/steps/<kind>.py` implements `StepExecutor.execute(ctx: StepContext) -> StepResult` for exactly one kind. `StepContext` = `{row, with_resolved, cwd = run.worktree_path, frame_start_sha, previous_attempt: Attempt | None, attempt, resume_signal: GateRecord | None, ports}`; `StepResult` = `{status, gate, output_ref, park: Park | None, redispatch: Redispatch | None}`. A row of kind `agent`, `git.commit` or `git.push` may declare `with {workdir}` — a repository-relative path that must name an initialized git submodule of the Run's worktree — and then `ctx.cwd` is that folder and the step operates on **that folder's own repository** instead of the worktree root; a `workdir` that does not resolve to an initialized submodule parks `misconfigured: workdir {path} is not an initialized submodule`, never a silent fall back to the root. That is the whole of the hub-Run workflow's mechanism: one Run on a hub repository whose `repos/*` submodules are working folders drives every member repository of a multi-repository initiative sequentially, on the same initiative branch, from specs read at the hub (AD-7, AD-12, AD-14, AD-17) *(ratified 2026-09-23, hub-Run initiative workflow)*. The registry in `application/steps/__init__.py` is the only enumeration of kinds; the validator, planner, graph builder and walker read it. Every worktree side effect of a signal (Answer archive + `## Human Answer`, Retry de-ambiguation archive, skip commit message) is performed by the resumed row's executor reading `resume_signal`, inside the engine step. The `agent` executor commits everything it writes before dispatch — in the `workdir`'s repository when the row declares one (AD-17), at the worktree root otherwise: WIP commit (`wip: story {id} attempt {n} (interrupted)`, only when dirty) → `project-context.md`, Answer archive, `## Verify Failure` → commit `orchestrator: prepare story {id} attempt {n}` (only when something was written) → `attempt.start_sha = HEAD` → dispatch; the harness always starts on a clean tree (`bmad-build-auto` step-01 halts otherwise). On `resume_signal = continue` after a `protected_path` park the `agent` executor does **not** dispatch: it re-applies its tail (protected-path check with `run.accepted_paths` excluded → routing → `Gateway.spend` → budget rule) over `previous_attempt`'s recorded result, on the same attempt number — no new attempt, no new spend; a `git.commit` row parked on `protected_path` re-runs whole on `continue`. Bounded automatic re-execution exists only as `retry {max, prompt}` (expect miss, same row) and `on_fail.redispatch {max}` (verify failure → append `## Verify Failure`, set `in-progress`, new attempt on the target row); each is a recorded `attempt` + `gate_record`, counted on `step_run.retry_count` / `redispatch_count`; exhaustion parks the Run; a redispatch whose target row is `skipped` is applied as `escalate` with reason `re-baseline failed after skip`. `blocked`, budget, timeout, protected-path, merge-conflict, internal and configuration failures are never re-executed automatically. `compose_prompt` in `steps/agent.py` is the only prompt builder; adapters pass it verbatim.
- **Amendment** *(issue #99, standing rules, 2026-12-25; pending the Operator's ratification)***:** `compose_prompt` also appends the Run's standing rules (AD-13 amendment), after `prompt_extra` and before the Answer, on every fresh dispatch of an `agent` row — any template, any role, the walker reading `run.standing_rules` as it stands when the row starts. They go through the row's new sixth `prompts` clause, `standing`, whose `{rules}` token receives one `- ` line per rule; a row that declares no `standing` clause receives the lines bare, the Operator's own words, as an undeclared `answer` does. A resumed session (`mode: session`, template `retry {resume_session}`), a consult and an Operator session are not sent them.
- **Amendment** *(issue workflows, 2026-12-25; pending the Operator's ratification)***:** `pr.merge` waits inside its one attempt for the checks of a pull request's head commit: it polls the `GitHub` port every 30 s and sleeps through the `Clock` port, for at most its `wait_min`, and ends on the first failing check. It declares green only after a 2-minute grace from its start and 1 minute without any change in the checks it sees, counting an unfinished CI suite and an unreported required check as pending. That is a wait for a state GitHub has not reached, bounded by the row, not a re-execution: the row runs once per attempt, `retry` stays the Operator's signal, and five unreadable polls in a row end the attempt with a park (`misconfigured`). Each poll that changes what the row saw is a line of its step log. A cancel kills no process group here (AD-13's cancel plan holds only `pgid`s), so the walker hands the row a new read-only port, `RunStatusReader` (`StepPorts.run_status`, one short session per read): the row reads the Run's status before every poll and immediately before the merge call, and a Run that is no longer `running` is never merged. A status that cannot be read (`RunStatusUnreadable`) counts as an unreadable poll during the wait and parks `misconfigured` just before the merge: no merge without a `running` answer. The executor reads the status, never writes one (AD-8).
- **Amendment** *(issue #128, 2027-01-02, approved by the Operator)***:** Before that, `pr.merge` waits the same way, for at most 2 minutes, for GitHub to show the pull request at the commit the Run pushed; a pull request still at another commit after that parks `push_rejected` as before.
- **Amendment** *(ratified 2026-11-01, senior unblock)***:** An `agent` row may declare `consult` (AD-22). `previous_attempt` means the row's newest attempt with `role = agent` (AD-21). A `rejected` retrospective routes through the row's existing `expect` contract on a marker naming the verdict, with `rejected` under `expect.blocked`; the row declares no `consult`, and never a new kind.

### AD-10 — Harness adapters implement one port, read only environment names from config, never read model output, and are offered only on a passing live Probe

- **Binds:** FR-8, FR-14, FR-16, FR-17, FR-21, FR-33; GUIDELINES §1.6
- **Prevents:** per-harness result parsing; harness flags in application code; per-Run values in shared config files; a stale stored flag standing between the Operator and *Start run*
- **Rule:** `domain/ports/harness.py`: `Harness{name, capabilities{preassign_session, resume, native_tracing}, run(cwd, prompt, env, model, session_id?) -> HarnessResult, resume(cwd, session_id, message, env) -> HarnessResult, resume_command(cwd, session_id), probe() -> ProbeResult{ok, failing_reason?, version, models[]}}` — the adapter's `probe()` shells the script's `probe` verb, so the gate below is reached through the port, never by application code touching a process (AD-2). One adapter per harness in `infrastructure/harness/<name>/adapter.py`. Static config under `AGENT_HOME` is written only by `scripts/harness/<name>.sh` (`install` at image build, `configure` at container start) and references environment variable *names* only (Codex `env_http_headers`, OpenCode `{env:NAME}`, Claude `ANTHROPIC_CUSTOM_HEADERS` from env); adapters write nothing under `AGENT_HOME`. `scripts/harness/_common.sh` is normative: it declares `HARNESS_ENV_CONTRACT` = `{ORCH_RUN_ID, ORCH_ATTEMPT_ID, ORCH_STORY_ID, ORCH_HARNESS, ORCH_PROJECT, ORCH_TAGS, ORCH_LANGFUSE_TAGS, TRACEPARENT, LITELLM_BASE_URL, LITELLM_API_KEY, LANGFUSE_BASE_URL, LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_ENVIRONMENT, ORCH_LOG_CONTENT}`, and each `scripts/harness/<name>.sh` declares `HARNESS_ENV_ALIASES` (the harness-native names derived from those, e.g. claude `ANTHROPIC_AUTH_TOKEN=$LITELLM_API_KEY`, `ANTHROPIC_CUSTOM_HEADERS`; opencode `LANGFUSE_BASEURL`, `LANGFUSE_USER_ID`); `env_for(attempt)` populates exactly contract + the harness's aliases + the Project's env vars, and a unit test asserts the adapter's key set equals the two script lists. The container is the sandbox: Codex runs `danger-full-access`, Claude `dontAsk` with `CLAUDE_ALLOWED_TOOLS`, OpenCode config-driven permissions. Adapters return `HarnessResult{session_id, exit_code, usage, log_path}` and nothing interpreted. `resume` delivers into a recorded session only on the parked row itself — template `retry {resume_session}`, and an Answer or Retry Signal with `mode: session` (AD-13); no row ever resumes another row's session; an Attempt's `reply_available` = the harness's `capabilities.resume` ∧ a recorded `session_id` *(ratified 2026-09-15, FR-18/FR-20)*. **Every shipped harness resumes** *(ratified 2026-09-25, step handling — SPEC-step-handling CAP-4)*: `claude --resume {id}`, `codex exec resume {id}`, and `opencode run --session {id}` — the last correcting a `capabilities.resume = False` that had been recorded for `local` on the premise that OpenCode continues no session, which `packages/opencode/src/cli/cmd/run.ts` contradicts at the pinned `OPENCODE_VERSION` itself. A resume names its session id and nothing else: OpenCode's `--continue` guesses the last session of a directory other attempts share, and `--fork` mints a **new** session id, which would break the attempt's spend and trace attribution (AD-11) — neither is ever passed. A session id the harness no longer holds is a reported failure of that attempt (OpenCode: `Session not found`, exit 1), never a silent fresh session. Offering is live *(ratified 2026-09-15, FR-33)*: `probe` — a verb on `scripts/harness/<name>.sh` reusing `doctor`'s checks, exposed as `GET /harnesses/{name}/probe` — verifies CLI present at the pinned version, credentials valid, Gateway reachable, and enumerates the harness's models; `create_run` and pre-flight read the Probe result and a failure is the specific reason (`not logged in`, `gateway unreachable`), never a stored flag; `create_run` rejects a model outside the probed list with 422 naming the list, on every create, not only the form. The form probes on harness selection and on submit — other field changes re-run pure `plan_run` only; `create_run` re-runs the Probe inline once at create, and that result is what "nothing re-probes after" refers to, with one exception: the `start` of a saved Run re-reads the Probe exactly as `create_run` does (AD-13). Queued and parked Runs keep their harness and resume on it. Readiness is the operator-triggered deep diagnostic — persisted state, table `harness{name, enabled, last_readiness_at, failing_check, version_pin}`, an informational badge read by no gate — written only by `use_cases/harness_readiness` (`start(name)` creates the Run; `evaluate(run_id)` is called by the walker's final step for every Run of Project `readiness`; `sync_pins()` runs at container start and resets the badge of a harness whose pinned version changed — the Probe's version check is what refuses a drifted CLI): the badge is green only after an `epic@1` Run on `fixtures/readiness-repo/` (built-in Project `readiness`, uneditable; branch `readiness/{harness}/{date}`, never pushed; an ordinary Run on the Board) reaches `done` **and** the Story file reached `done` (proves subagent tool, file read/write, shell, and skill discovery from a Worktree — the Probe proves none of these) **and** the Run trace holds the attempt's spans (`claude`, `codex`) or generations under the Run session (`local`) **and** `Gateway.spend_for_attempt` returns a non-empty result for that attempt; each check is a line, the first failing one is `failing_check`; the trace check reads `Tracer.attempt_observed(run_id, attempt_id) -> bool`. The fixture is materialised at container start by `scripts/readiness_fixture.sh` (git init + `bmad.install` at `BMAD_VERSION`). `POST /harnesses/{name}/readiness` starts the run; `GET /harnesses` (probe results + badges) feeds New workflow. The Claude adapter additionally passes `--max-budget-usd` = remaining budget, omitted when `budget_usd` is null (AD-11); a harness exit caused by that cap is applied as park `budget`, never as an expect miss.
- **Amendment** *(ratified 2026-11-01, senior unblock)***:** A senior's session is a new harness session and is never resumed by the row's `agent` attempts. `reply_available` reads the newest `agent` attempt. A `verify_failed` consult therefore delivers its diagnosis through one further fresh `redispatch` of the target row, never into that row's session.
- **Amendment** *(2026-11-02, lead review of stories 2-3 and 2-5, within AD-23)***:** `Harness` gains `start_resume(cwd, session_id, message, env) -> HarnessHandle`, and `resume` is exactly `wait(start_resume(…))`, so a resumed process records its process group (AD-14). Session turns use it; the agent's own resume moves to it later (deferred). The `start` of a saved Run and `session_start` both re-read the Probe.
- **Amendment** *Amendment (orchestrator-client-kit, 2026-11-06).* The readiness Run plans `READINESS_TEMPLATE`, whose shipped default is `harness-readiness`, the single-file successor of `epic@1` + `story@1`; every check above is unchanged.
- **Amendment** *(initiative orchestrator-run-metrics)*: A harness's facts extractor (`infrastructure/harness/<name>/facts.py`, behind the `LogFacts` port) may read the attempt log after the harness has exited, tool calls included, for one purpose: writing the attempt's fact rows. Nothing it reads reaches a status, a gate, a route, a retry, a park or a prompt. Adapters still never read model output to drive execution.

### AD-11 — One Run, one Langfuse session; parented where the harness allows; every model call attributable to its attempt

- **Binds:** FR-17, FR-26, FR-27, FR-28, NFR-5
- **Prevents:** runs split across unlinked traces; two exporters per harness; spend that cannot be summed per Run or per attempt
- **Rule:** `create_run` creates the Run trace via the `Tracer` port (Langfuse SDK, `trace_id = create_trace_id(seed=run_id)`, `session.id = run_id`, tags `run:`, `project:`) and stores `run.trace_id`. Each attempt runs inside a child span whose W3C `TRACEPARENT` is exported into the harness env. `claude` and `codex` export native OTLP to Langfuse and parent under it; `local` (OpenCode) uses the Langfuse plugin (`LANGFUSE_BASEURL`, `LANGFUSE_USER_ID = run_id`) and is found by user id. Every gateway request carries, from `env_for(attempt)` through the harness's env-name header mechanism, `langfuse_session_id: <run_id>` + `langfuse_tags: [run:, attempt:, story:, harness:, project:]` (traces) and `x-litellm-end-user-id: <run_id>` + `x-litellm-session-id: <attempt_id>` + `x-litellm-tags: run:,attempt:,story:,harness:,project:` (spend logs; all recorded by the open-source proxy). `Gateway.spend_for_attempt(run_id, attempt_id) -> AttemptSpend{usd, tokens_in, tokens_out, provisional}` reads `GET /spend/logs/v2?end_user=<run_id>&session_id=<attempt_id>` with `LITELLM_SPEND_KEY` (never the harness key) and sums; an empty result falls back to `HarnessResult.usage` marked `provisional`, replaced on the next check. It is called after every `agent` attempt (retries included), before verify, writes `attempt.cost_usd`/tokens, and `run.spend_usd` is the sum over attempts; `budget_usd` is optional — null shows `tracked, no cap` and the budget rule is a no-op, tracking itself is untouched and authoritative *(ratified 2026-09-15, FR-17)*; when set, `spend_usd > budget_usd` parks the Run with `park_kind = budget` while the row keeps its routed status, so `budget_raise` resumes at that status (a `blocked` row re-parks as `blocked` at once, without a dispatch). A harness has exactly one exporter. Cost per path is a SQL sum of `attempt.cost_usd` over the path prefix.

### AD-12 — The (Repository, branch) partition is the lock; a saved Run enters the engine only when started [ADOPTED]

- **Binds:** FR-8, FR-13, FR-25
- **Prevents:** a separate lock table, lock release on park, a dependency poller, a second writer for dependent Runs, a new status token for waiting conditions, an initiative's dependency graph living only in comments
- **Rule:** `engine.enqueue(run_id, partition_key = "{repository_id}:{branch}")` — the **declared** branch of the plan's `git.worktree` row (never an allocated fresh name, which by AD-7 cannot collide); an `initiative` plan uses its base branch, and its per-epic branches are guarded by AD-14's held-branch refusal, not by the key *(ratified 2026-09-15, FR-13; formerly `repository_id` — the port's `partition_key` widens to `str`)* — on one queue with global concurrency `MAX_ACTIVE_RUNS` (instance setting, default 2, read at container start; a change is a restart, not a `DBOS_APPLICATION_VERSION` bump) and partition concurrency 1. `engine.enqueue` is idempotent on `run_id`: the adapter derives the workflow identity from `run_id`, so a second enqueue of the same Run is a recorded no-op; the adapter's enqueue participates in the caller's unit of work (the engine shares the database), and container start sweeps the residue of any crash — every Run whose `engine_ref` is null and whose `after_run_ids` is non-empty and wholly `done` is enqueued. The partition and the global slot are held for the Run's whole life, including `needs_you` (PRD FR-13 states the trade-off); a Run whose `engine_ref` is null holds neither, nor its branch (AD-14) *(ratified 2026-09-23, multi-repository initiative dispatch)*. A merge Run declares its repository's integration branch with `mode: attach` (AD-7), so its key is `{repository_id}:{that branch}` and the merges of one repository serialize on it however many epics fan in. Runs on the same Repository but different branches execute concurrently; pre-flight surfaces the shared-repository warning with the facts and *Start run* requires the explicit confirmation (FR-8), never a silent queue. *Save* and `after:` dependencies *(ratified 2026-09-15, FR-8/FR-13 — the F4-wave delta; none of it is in code yet)*: *Save* persists the planned rows and calls no `engine.enqueue` — a saved Run is status `queued` with `engine_ref` null; the null **is** the saved state, no extra flag, no new token (application reads only its *presence*; the content stays adapter-only, AD-6) — and enters the engine on the Operator's `start` Signal (AD-13), or, when `run.after_run_ids` is non-empty, when its predecessors end: the writer applying a Run's terminal transition (AD-8) resolves its dependents (`engine_ref` null only) in the same unit of work — **all** predecessors `done` → `engine.enqueue(dependent)`; **any** predecessor `failed | cancelled` → dependent `needs_you`, `park_kind = dependency`, `park_path` null, gate record, the reason naming that predecessor. `after_run_ids` is a fan-in list (uuid, empty by default), and neither `start` nor `continue` on a `dependency` park clears it *(ratified 2026-09-23, multi-repository initiative dispatch; post-mortem proposal A)*: resolution only ever considers Runs whose `engine_ref` is null, so clearing buys nothing, and the retained edges are the durable record an initiative's DAG is rendered from. `use_cases/queue.list_queue()` joins `engine.list_queue()` with `run`, appends the saved Runs, and returns the FR-25 row with `reason ∈ {branch held by {run}, "global concurrency, held by {runs}", running, waiting for your answer, "waiting for runs {x, …}", saved — not started}` — reason texts, never status tokens; there is no queue state table; the renames from `repository lock held by {label}` / `held by {labels}` revise test-pinned strings and land only as the Operator revision of 2026-09-15 (anchor exception 4), named and dated in the revising story. Pre-flight names the holding Run, and both it and the queue's `branch held by {run}` note read only Runs that are in the engine — a saved Run is never the holder. A multi-repository initiative is reachable as **one** Run on a hub repository whose `repos/*` submodules are working folders — each epic's steps inside its submodule (`with {workdir}`, AD-9), sequentially, all on the same initiative branch taken `mode: attach` in the hub and created-or-checked-out in each submodule by `git.submodule` (AD-14), specs read from the hub at plan time (AD-7) *(ratified 2026-09-23, hub-Run initiative workflow)*. It is template-expressed: it needs no endpoint and no per-Run initiative field — it is an ordinary Run started from `/workflows/new`, and its partition key is the hub's `{repository_id}:{branch}` like any other Run's, which means member repositories are serialized only by the Run being one, and a second Run writing the same submodule is the Operator's to avoid.
- **Amendment** *(initiative orchestrator-initiative-steps, 2026-11-22)***:**
  - The port's method becomes `enqueue(run_id, partition_key, lane: Literal["walk", "interactive"])`. The use case derives `lane` from the planned template: `interactive` when its `type` is `interactive` (AD-15, amended) and its plan holds a `conversation` row, `walk` otherwise. The adapter reads no database.
  - The `interactive` lane is a third queue. Its width is the new setting `MAX_INTERACTIVE_RUNS` (default 4), added to the settings module and `.env.example` together (hard rule 8). The session queue's width becomes `MAX_ACTIVE_RUNS + MAX_INTERACTIVE_RUNS`.
  - The partition key is unchanged, `{repository_id}:{branch}`. Partition concurrency is 1 in every lane. It is counted per queue, so a `walk` Run and an `interactive` Run on the same key can walk at once; a merge Run holds no `conversation` row, so every merge of a repository walks in the `walk` lane and the merges serialize on their key (gate item 5, § 10).
  - `list_queue()` returns `lane` for each entry, and positions are counted per lane.
  - Everything else in AD-12 stands. A `walk` Run keeps its global slot for its whole life, including `needs_you`.

### AD-13 — Signals are an enumerated contract that writes the database; worktree effects happen in the resumed step, except cancel

- **Binds:** FR-8, FR-13, FR-16..FR-21
- **Prevents:** endpoints that talk to the engine directly; side effects done twice or never; ad-hoc resume paths; orphaned worktrees and processes
- **Rule:** A use case never blocks; it returns `Park(reason, kind ∈ {blocked, checkpoint, verify_failed, budget, timeout, push_rejected, protected_path, misconfigured, plan_stale, internal, dependency, merge_conflict})` — `push_rejected` also carries `sync: branch diverged`; `misconfigured` also carries `no story file`, `ambiguous story file`, `unexpected status: {s}`, `harness exit {code}`, `gateway unreachable`, `branch held by {run}` (the AD-14 worktree backstop — needs its PRD §4.6 line); `timeout` carries both `stalled {path}: no activity for {n} min` and `timeout {path} after {n} min`; `dependency` (reason `run {x} ended {status}`, `park_path` null) is written outside any step by the predecessor's terminal transition and never expires — no `recv` exists for it (AD-8, AD-12; ratified 2026-09-15); `merge_conflict` (reason `merge conflict: {from} into {branch}`) is written by the `git.merge` executor on a conflicted merge and admits `retry` and `cancel` only *(ratified 2026-09-23, multi-repository initiative dispatch; post-mortem proposal D)*; the PRD §4.6 table is the reason-text and admitted-signal contract — and the engine adapter waits with a single `recv` on `human:{run_id}` (30 days; expiry is applied by the walker as Run `failed`, reason `parked 30 days`). Routers call `signal_run(run_id, Signal)`:
- **Amendment** *(ratified 2026-11-01, senior unblock)***:** `ParkKind` gains `paused`. `misconfigured` also carries `provider error: {message}`, read from the attempt's result or log, and a provider credit or rate failure takes that reason in place of `harness exit {code}`. `answer`, `retry` and `continue` accept an optional `stop` (AD-24). The table gains `pause`, `session_start` and `session_end`, and `session_start` and `terminal_start` refuse each other.
- **Amendment** *(initiative orchestrator-initiative-steps, 2026-11-22)***:**
  - `Park.kind` gains `conversation`, added to the amended list in `domain/statuses.py`. A parked conversation row has status `checkpoint`. The Run's status is `needs_you`, as for every park (AD-8).
  - A new signal, `step_close`, is sent by the machine only (AD-38). It carries `park_seq`.
  - `skip_step` with `payload.forced: true` carries `park_seq` and is admitted on a `conversation` stop. Its reason reads `skipped, forced`. A plain `skip_step` on a `conversation` stop is refused, so it can't become a second way to end a step.
  - Every skipping signal (`skip_step`, `skip_story`, `skip_epic`, forced or not) is refused on a row of role `spec-gate` of a Run in the `interactive` lane (`run.lane`, AD-12 amended), the spec workflow's gate (FR-8). The per-epic `spec-gate` rows of a `walk` Run, the build's, keep today's skips (gate item 2, § 10).
  - `signal_run` refuses a `park_seq` mismatch (AD-24). The walk discards a received message whose `park_seq` is not the Run's current one and waits again. That is a walker change.
  - `chat_close.VERBS` gains `step_close: "step closed"`. The announcer and `chat_poll` post nothing for a `conversation` stop. The board and the lists are how she is told (FR-21).
- **Amendment** *(issue #99, standing rules, 2026-12-25; pending the Operator's ratification)***:**
  - `answer` accepts an optional `standing: true`. The answer is applied exactly as before and `signal_run`, in the same unit of work, also appends `{id, text, path, at}` to the new Run field `run.standing_rules` (`text` = the answer's text, required: `validate` refuses a standing answer without one with 409 `a standing answer needs text`, before anything is written; `path` = `run.park_path`). It is a Run field the Operator writes, never a status; `signal_run` stays its only writer (AD-8).
  - A new signal, `revoke_rule {rule_id}`, removes one rule. Like `pause` it applies no Run transition and calls no engine; it is admitted in every non-terminal status when `rule_id` names a rule of the Run (409 otherwise), refused while a senior session holds the Run, and `run_admitted_signals` lists it, last, while the Run holds a rule.
  - The gate records of both signals are the history of the list; `run.standing_rules` is read by the `agent` executor (AD-9 amendment) and shown in the Run detail.

| `Signal.kind` | Valid when | `signal_run` writes | Effects in the resumed engine step | Row transition |
| --- | --- | --- | --- | --- |
| `answer {text, mode: restart \| session}` | `park_kind ∈ {blocked, checkpoint}` on an `agent` row (at a spec checkpoint = *Reject with a reason*); `mode: session` additionally requires the Attempt `reply_available`, else 422 naming the reason | gate_record with text and mode | restart: executor archives the Story file to `stories/.answers/{id}-attempt-{n}.md` with `## Human Answer`, then first-dispatches with the Answer suffix; session: `Harness.resume` delivers the Answer into the recorded session (AD-10) — nothing archived, no re-plan | `blocked → queued` / `checkpoint → queued` |
| `continue` | `park_kind ∈ {checkpoint, protected_path, plan_stale, dependency}` | gate_record (protected_path: the accepted file list) | `agent` row at checkpoint: re-dispatch without the halt suffix; `checkpoint` row: none; `protected_path`: routing resumes on the same tree, no dispatch; `plan_stale`: the recorded plan proceeds; `dependency`: `engine.enqueue` — start anyway, `after_run_ids` retained (AD-12) | `checkpoint → queued` / `→ done`; `error → running → routed status`; `plan_stale`: the `plan.check` row `→ done`; `dependency`: Run `needs_you → queued`, no row changes |
| `retry {text?, mode: restart \| session}` | `park_kind ∈ {timeout, push_rejected, misconfigured, internal, verify_failed, merge_conflict}` or row `error`; `mode: session` additionally requires `reply_available`, else 422. **`mode` defaults to `session` when `reply_available`, else to `restart`** *(ratified 2026-09-25, step handling — SPEC-step-handling CAP-3; formerly unstated, which the implementation resolved as `restart` and so discarded a resumable session by default)*: resume is what Retry means, restart is the Operator's opt-out, and a stop that cannot resume states which of the two reasons — no recorded `session_id`, or a harness without `resume` — put it there rather than restarting silently | gate_record with mode and text | restart: executor archives all-but-newest ambiguous files, then re-runs, **with `text` as the retry prompt in front of the composed dispatch** *(ratified 2026-09-25, step handling — SPEC-step-handling CAP-2)*; on `push_rejected` and `verify_failed` rows a `Git.sync` runs first; on `merge_conflict` the `git.merge` row re-runs whole, aborting any merge in progress first, and a merge the Operator completed and pushed out of band ends `done · already merged`; session: the recorded session resumes with the Operator's instruction, context kept — **`text` is that instruction**, and a Template's own `retry {prompt}` is what stands in when the Operator supplied none, never the reverse | `error → queued` |
| `start` *(ratified 2026-09-15, FR-8/FR-13)* | `engine_ref` null **and** status `queued` (a saved Run; a dependency-parked Run admits only Continue/Cancel) | gate_record (event `started_by_operator`); `engine.enqueue` (AD-12); `after_run_ids` retained *(ratified 2026-09-23)* | none | none; the Run leaves `saved — not started`; it also re-reads the Probe exactly as `create_run` does (AD-10) |
| `skip_step` *(ratified 2026-09-25, step handling — SPEC-step-handling CAP-1)* | `park_path` names a row whose status is `blocked \| checkpoint \| error` — **every** park kind, none excluded, since the Operator decides whether one row is worth skipping and a park kind cannot decide that for them. The two stops it therefore does not reach are the two that park no skippable row: `dependency`, which names no row at all, and a `budget` park taken after a row ended `done` | gate_record; **that row only** `→ skipped (skipped by operator)` | none — no dispatch, no worktree write; the walker resumes at the next row | `blocked \| checkpoint \| error → skipped`, Run `needs_you → running` |
| `skip_story` | `park_kind ∉ {budget, plan_stale, push_rejected, dependency}` and `park_path` inside a story frame | gate_record; every non-terminal `agent`/`checkpoint` row of the innermost `…stories[n]` frame `→ skipped (skipped by operator)`; the frame's `git.commit` message re-resolved to `story {id}: skipped by operator` | the frame's `verify` row runs as the re-baseline, then `git.commit` | as stated |
| `skip_epic` | `park_kind ∉ {budget, plan_stale, dependency}` and `park_path` inside an `epics[i]` frame | every non-terminal row of the remaining story frames of that epic `→ skipped`, plus the current frame's `agent`/`checkpoint` rows and — after `re-baseline failed after skip` — its `error` verify row; the current story's `git.commit` row and the epic's `git.push` / `pr.link` stay planned (marked skipped only when the push itself is the stop) | commit-guard, push and compare link run, then the next epic | as stated |
| `budget_raise {budget_usd}` | `park_kind = budget` and `budget_usd > spend_usd` | `run.budget_usd`, gate_record; when the parked row is `blocked | checkpoint` it rewrites `park_kind` to that status in the same unit of work and does **not** call `engine.signal` (the Run stays `needs_you`, the Question is the earlier gate record) | none | none; when the row is `done` the walker resumes at the next row |
| `cancel` | any non-terminal | gate_record; `ProcessRunner.kill_group(attempt.pgid)`; `engine.cancel`; for each `run.worktrees[]`: `Git.remove_worktree`, `Git.delete_branch` when `created_branch and not pushed` — each effect a recorded no-op when its referent (attempt, engine workflow, worktree) does not exist | none (the walker's late result is absorbed) | `planned/queued → skipped`, Run `→ cancelled` |
| `terminal_start` | `needs_you` and not `terminal_session` | `terminal_session = true`, gate_record (sent by web-client when the command is copied) | none | none |
| `terminal_release` | `terminal_session` | `terminal_session = false`, gate_record | none | none |
| `terminal_resume` | sent by the scheduled job `terminal_poll` after two consecutive clean `done` polls | the `agent` row `→ done` (actor `terminal`), `terminal_session = false`, the successor row `planned → queued`, gate_record | verify runs | `blocked → done`, verify `→ queued` |
| `revoke_rule {rule_id}` *(issue #99, 2026-12-25; pending ratification)* | any non-terminal, and `rule_id` names one of `run.standing_rules` | that rule removed from `run.standing_rules`, gate_record | none | none |
| `pause` | Run `running` and not already requested | `run.pause_requested = true`, gate_record | `apply_step_result`, on finishing a row that left the Run `running`, parks `paused` on the next row and clears the flag; a row that parks by itself keeps its own stop and clears the flag | none; `paused` admits `continue`, `cancel`, `session_start` |
| `session_start {scope, harness, model}` | `needs_you`, `park_path` set, not `terminal_session` | `run.senior_session = true`, gate_record | none | none |
| `session_end {confirmed_paths?}` | `run.senior_session` and no turn running; refused with 409 naming each anchor edit that is neither confirmed nor reverted | `run.senior_session = false`, gate_record listing the confirmed files; `run.accepted_paths` unchanged, because that list exempts files from every later check *(2026-11-02, lead review; awaits Operator ratification)* | none; the Operator then sends an ordinary signal | none |

A `mode: session` answer or retry *(ratified 2026-09-15, FR-18/FR-20 — IMP-003; not in code yet)* is a **new Attempt on the same row**: `n+1`, `session_id` inherited from the resumed Attempt (that continuity is what "context kept" means), `start_sha = HEAD` at delivery, `env_for` of the new Attempt — so spend, trace, and the AD-17 range all bill to it; `mark_started`/`mark_finished`, the protected-path check, FR-16 routing, `Gateway.spend` and the budget rule run exactly as after a dispatch; the prepare commit is skipped (nothing was written). `Harness.resume` returns a `HarnessResult` like `run` (AD-10).

`Harness.resume_command(cwd, session_id)` is prefixed with `env_for(attempt)` (`env ORCH_RUN_ID=… …`), so a terminal session's gateway calls are attributed to the attempt like any other.

`PUT /runs/{id}/files` (spec folder only, `needs_you` and not `terminal_session`, never `stories.yaml` or `epics.yaml` — the planned list files are read-only, `planned at {plan_ref}`) commits the edit immediately as `spec: operator edit (orchestrator)`; it and `cancel` are the only worktree writes outside an engine step. `terminal_poll` runs every 30 s over Runs with `terminal_session and status = needs_you`.

### AD-14 — All filesystem, git and process side effects go through three ports; one worktree per (Run, branch) [ADOPTED]

- **Binds:** FR-4, FR-9, FR-11, FR-12, FR-15, FR-16, FR-18..FR-20, FR-23, NFR-3
- **Prevents:** shell strings or file I/O in use cases; a harness inheriting the orchestrator's environment; orphaned worktrees when an initiative spans branches
- **Rule:** `Git` port (`ls_remote`, `read_file(ref, path)`, `list_files(ref, prefix)`, `branch_exists`, `clone_base`, `worktree_add`, `sync`, `status`, `diff_names(from_sha)`, `commit`, `push`, `remove_worktree`, `delete_branch`, and *(ratified 2026-09-23, multi-repository initiative dispatch)* `merge` — merge a ref into the current worktree's branch, aborting any merge in progress first — and *(ratified 2026-09-23, hub-Run initiative workflow)* the submodule operations — `submodule_update(worktree)`, the init + update of the Run's worktree's submodules, `submodule_path(worktree, workdir)`, the read-only probe — the initialized submodule that `workdir` names, repository-relative and normalised, or nothing — which reads and mutates no checkout and is what per-dispatch `workdir` verification asks, precisely because `submodule update` in its default checkout mode resets a submodule to the gitlink the hub's index records and so would discard an advanced member checkout *(ratified 2026-09-23, hub-Run initiative workflow — H6 defect fix)*, `submodule_checkout(worktree, workdir, branch, base?)`, create-or-checkout of `branch` inside the submodule at `workdir` with upstream set, cut from `origin/{branch}` when that submodule's remote holds it and from the submodule's current HEAD otherwise, and the `workdir` variants of `commit` and `push`, which run in the submodule's own repository), `Workspace` port (`read`, `write`, `glob`, `exists`, `move`, `tree` — rooted at the Run's current worktree, unavailable before the first `git.worktree` row, path traversal rejected) and `ProcessRunner` port (`start(cmd, cwd, env, timeout_min?, stall_min?) -> {pid, pgid}`, `wait`, `kill_group(pgid)`); both timers live in the `ProcessRunner`, the engine never times a step: `timeout_min` is the wall clock (kill group → row `error`, reason `timeout {path} after {n} min`) — on an `agent` row only when the Template declares it, no default hard kill *(ratified 2026-09-15, FR-10)* — and `stall_min` is the default liveness signal for `agent` rows, passed only by the `agent` executor, never for `shell` or `git.*`. The runner's stall signal is exactly: no mtime change under `cwd` (`.git` included, which covers commits) and no growth of the attempt log for `n` minutes → kill group; `wait` returns a result discriminated `{exited(code) | timed_out | stalled}`, and the `agent` executor composes the park (row `error`, reason `stalled {path}: no activity for {n} min`; template-tunable via `stall_min`, default 30) — the expected-Story-file judgment belongs to the executor's `expect` evaluation, never to the runner. Base clones live at `/work/{project}/{repo}/base` with a detached `HEAD` (so any branch, the default one included, can be added as a worktree), worktrees at `/work/{project}/{repo}/wt/{branch}`, logs at `/work/logs/{run_id}/`, all on the named volume `work`. `git.worktree` adds or reuses `wt/{branch}` (reuse when clean, refuse when dirty — and the cleanliness asked is the worktree's own, `Git.status(ignore_submodules=True)`, since a hub Run advances its members on purpose and never commits the gitlink move, so an advanced submodule is never dirt *(ratified 2026-09-24, hub-Run initiative workflow — H7 defect fix)*; *(amended by the Operator, 2027-01-01, issue #142)* a dirty worktree that no running Run holds is not refused: its leftover is kept in a `wip:` commit and the worktree is reused. It is still refused when a merge is in progress, when a leftover path is a protected anchor, or when that commit fails), appends `{branch, path, created_branch, pushed: false}` to `run.worktrees[]` if absent, and sets `run.worktree_path` to it; `git.push` sets `pushed` on the matching entry and refuses `branch == repository.default_branch`; `pr.link` appends to `run.compare_urls[]`; a submodule is a working folder inside a worktree, never a second workspace *(ratified 2026-09-23, hub-Run initiative workflow)* — every submodule operation runs under the adapter's existing per-command `GIT_ASKPASS` credential path (AD-5), because a member repository may be private; a harness or `shell` row never receives `GITHUB_TOKEN`, which is **why** submodule materialisation and member-repository pushes are orchestrator step kinds and never template shell commands; a `git.push` declaring `workdir` pushes that submodule's branch to the submodule's own origin, and its refusal of `branch == default_branch` reads the **submodule's** default branch, not the Run Repository's; `run.worktrees[]` tracks the Run's own worktrees only, so a `workdir` push sets no `pushed` flag there and `cancel`'s branch deletion never reaches into a submodule; and the hub Run never commits gitlink pointer moves — the hub-side `git.commit` (no `workdir`) stages the spec folder only, and a submodule pointer is not spec content; pre-flight refuses when the branch a `git.worktree` row of the plan was declared from is held by a worktree **or declared by a `git.worktree` row** of a non-terminal Run **whose `engine_ref` is not null** — planned rows exist from `create_run` (AD-7), so a Run that is in the engine guards its branches before it materialises anything, while a saved Run holds none *(ratified 2026-09-23, multi-repository initiative dispatch)*: it can enter the engine only through `start`, which re-runs exactly these pre-flight lines, or through dependency resolution, where AD-12's partition serializes it against every Run on that branch; the allocated name is fresh by construction, so only the declared one can collide. The executor is the backstop for the residual race: `git.worktree` parks `misconfigured: branch held by {run}` when `wt/{branch}` is registered in another non-terminal Run's `worktrees[]`. A `git.worktree` declaring `with {mode: attach}` (AD-7) shares one branch across Runs deliberately — a repository's integration branch — so the fresh-branch guarantee is waived for those frames and for those only; the `{repository_id}:{branch}` partition is what keeps two Runs from writing it at once, which means the backstop is never reached rather than relaxed *(ratified 2026-09-23, multi-repository initiative dispatch; post-mortem proposal D)*. `repository.clone_check{status, at, output, bmad_version}` is written only by `use_cases/projects.run_clone_check` (project save, `POST /repositories/{id}/clone-check`, scheduled job `clone_check`), which also reads `_bmad/_config/manifest.yaml` at the default branch (`bmad_version` = its version, `missing`, or `outdated` against `BMAD_VERSION`); a failing check never blocks the save; `create_run` returns 409 while it is `failed`; `Git.sync` is a recorded no-op when `rev-parse --abbrev-ref @{upstream}` fails (no upstream); `git.worktree` runs no install of its own — `repository.install_command` is a declared template `shell` row (`run: "{{repository.install_command}}"`), and a repository with no command plans it `skipped · no command` *(ratified 2026-09-27, Operator decision: what a Run executes is readable off its template; supersedes the sentence that ran the install inside the kind, which also double-ran it wherever a template declared a setup row)*; pre-flight's `origin reachable` reads `Git.ls_remote` and writes nothing. Every harness process starts in its own session/process group with the AD-10 env; `attempt.pgid` is recorded before the process is awaited; a re-attempt first kills the recorded group and waits for `.git/index.lock` to vanish. Scheduled jobs: `clone_check` (daily), `worktree_gc` (removes worktrees and logs of terminal Runs after 7 days, iterating `run.worktrees[]`), `terminal_poll` (30 s).
- **Amendment** *(initiative orchestrator-initiative-steps, 2026-11-22)***:** A `git.push` row may declare `with {allow_default_branch: true}` only in an `interactive` template; it then pushes the default branch of a worktree attached with `mode: attach`, never forced. Every other `git.push` keeps the refusal.
- **Amendment** *(issue workflows, 2026-12-25; pending the Operator's ratification)***:** `pr.link` no longer describes the only way a Run reaches a pull request. A fourth side-effect port, `GitHub` (`domain/ports/github.py`, REST adapter, AD-5 amended), carries the HTTP side effects of three kinds: `issue.read` writes one issue into the worktree through the `Workspace` port; `pr.open` opens the pull request `branch → base`, or updates the open one, so a retry never opens a second; `pr.merge` merges it into its base once every check on its head is green, at the head sha it checked, and only when that head is the worktree's HEAD (the commit this Run pushed), then deletes the head branch. A worktree file these kinds read or write (`body_file`, the issue file) is refused when it, or a folder above it, is a symbolic link. A Run can therefore merge into a repository's default branch through `pr.merge` — a GitHub merge of a reviewed, checked pull request, never a push: `git.push` keeps refusing the default branch. The owner/repo pair is read off `repository.url` with `pr.link`'s pattern; any other host parks `misconfigured`. `run.compare_urls[]` is still written by `pr.link` alone.

### AD-15 — Templates are immutable versions validated by one function; variables do not inherit; the graph is computed once *(amended 2026-11-11, initiative orchestrator-instance-guide)*

- **Binds:** FR-5, FR-6, FR-7, FR-29, FR-34, NFR-6
- **Prevents:** a second parser in TypeScript; a Run resolving a changed callee; a callee reading its caller's scope; graph nodes that do not join to rows
- **Rule:** `application/templates/validate.py` is the single parser/validator and implements exactly the "Template DSL v1 keys" table in the Structural Seed: unknown keys, unbound variables, unknown kinds, nested or multiple `for_each` per file, expressions beyond the grammar, cycles, depth > 3, callee input name/type mismatches, non-literal `version`, `parallel`, `timeout_min`/`on_fail` on `template` are rejected; a missing `gate` is reported as `unvalidated`. Errors carry `{template, version, line, reason}`. A callee sees only its declared `inputs`; item bindings are inputs of type `item`, and their **fields are unchecked by design** — a list entry is repository content the validator cannot see, so `{{epic.workdir}}` and `{{epic.quality_gate}}` are grammar-checked and nothing more, and an omitted field resolves empty (AD-7) *(ratified 2026-09-23, hub-Run initiative workflow)*; entity inputs expose a fixed field whitelist (`project.name`, `repository.url | default_branch | install_command | quality_gate_command | unit_test_command`). `POST /templates/{name}/validate`, `plan_run` and `application/graph.py` call it. Saving creates version n+1; a version pinned by any Run, directly or as a callee, is frozen. `graph.py` produces `{nodes, edges, groups, statuses?}` for `GET /templates/{name}/{v}/graph` (node id = template-relative path without indices, e.g. `stories.story.build`; callee calls collapsed) and `GET /runs/{id}/graph` (node id = `step_run.path`, group id = path prefix); group status is computed only there by one rule — `error | blocked | checkpoint` if any row is; else `running` if any; else `skipped` when all are `skipped`; else `done` when all are `done | skipped`; else `queued | planned`. The template graph is index-free with loops unexpanded and calls collapsed; the run graph is the expanded rows. Every node carries `step_run.label` beside `path`; cards and strips show `label`, the Steps table and gate record show `path`. A cancelled Run's group tokens are not derived; the Run token `CAN` wins. web-client lays out with `@dagrejs/dagre` and renders SVG, read-only, embedded in the Run detail — the standalone `?view=diagram` surface is retired and redirects there *(ratified 2026-09-15, FR-29)*. The diagram maps **stored tokens** to the FR-29 border-colour dialect — `done`→green, `running`→blue (`signal-criterion`, revived for exactly this surface), `error`→red, `blocked | checkpoint`→amber, `planned | queued`→grey, `skipped | cancelled`→faint grey, never green (NFR-6's one-signal-per-surface rule is exempted here, colour-never-alone is not) — and derives nothing new: loop iterations render as one group box per path prefix (`epics[0]`, `epics[0].stories[2]`) whose token and border carry the group-status rule above; `graph.py` computes each group's `k/n steps` into the `groups` payload — `k` = rows `done`, `n` = rows not `skipped`, and an all-`skipped` group shows no count; expansion is one level per click, never hover. A leaf node navigates to the Step-run detail (FR-34) at `/workflows/:runId/steps/{path}` with the Path in **dot-index form** (`epics.0.stories.3.build`); one web-client util owns the bracket ↔ dot-index bijection, encode and decode in the same module — the API accepts and returns canonical bracket Paths, never dot-index, and `validate.py` rejects an all-digit step `id`, which would break the bijection.
- **Amendment** *Amendment (orchestrator-client-kit, 2026-11-06).* A `for_each` may hold one `for_each` among its `steps`: loop depth is at most **2 per file**, and each `steps` list holds at most one `for_each` (`nested for_each` is reported at depth 3, `second for_each` for a second loop in one list). A `for_each` may declare `bind:`, a map of names (`[a-z_][a-z0-9_]*`, the expression grammar's names) to string values resolved once per item, after the item's `as` name is bound, and added to that item's scope as text; a value that is exactly one `{{name}}` of an `item`, `project` or `repository` name is `invalid value`. A bind name is text: `{{name}}` interpolates it, `{{name.field}}` is `unknown field`, a whole `{{name}}` binds a callee input of type `string`, `path` or `enum` (as any text value does), and it reads as a string in `timeout_min`/`stall_min`. Steps inside a loop see the file's declared `inputs` plus the `as` and `bind` names of **every enclosing loop** and of their own loop. A loop's own `for_each` and `only` see only the names of the loops around it; its own pause conditions and `bind` values also see its own `as` (never its own `bind` names). A loop's `as` or `bind` name equal to an enclosing loop's `as` or `bind` name, a `bind` name equal to its own loop's `as` or to an input name, or two equal `bind` names, is rejected (`loop name already bound`); nothing else about names changes. A step id is unique within its own `steps` list; the index-free path (`epics.stories.build`) is the unique key the template graph, `unvalidated` and the planner use; an outer loop's graph group lists every node inside it, the inner loop's nodes included. No rule rejects a file of depth 0 or 1 that validated before this amendment. Call rules are unchanged: `uses: template` stays accepted, a callee sees only its declared `inputs`, call depth ≤ 3. An input may carry an optional `description` string, returned with the version's `inputs`. A stored version's number is the row's, never the text's `version:` line: the planner, `pinned_versions`, callee lookup and plan errors read the row number.
- **Amendment** *(initiative orchestrator-initiative-steps, 2026-11-22)***:**
  - **The type.** New top-level key `type: interactive | auto`, default `auto`, so every stored template keeps its behaviour with zero edits. It is part of the immutable version.
  - **The `conversation` kind** is valid only in an `interactive` template:
    - `with: {skill, persona, step}`: `step` is the step id the package names, and `persona` is a repository-relative path;
    - `expect.files` is one literal path, the step file, with no glob characters; `expect.success` and `expect.blocked` work as for `agent`;
    - `writes`: the anchors this step may produce (AD-17, amended);
    - `prompts.open` and `prompts.close`, both required.
  - **Role.** A `conversation` row declares `role: plan`. The ten roles stay closed (G4).
  - **The round.** An `interactive` template may declare the input `round_steps: { type: string, required: false }`, a comma-joined list of step ids. The planner plans every row as today. At execute time, a `conversation` row whose `with.step` is not in a non-empty `round_steps` returns `skipped` with the reason `not in this round`. No planner or DSL change: planning stays pure (AD-7).
  - **Versions.** `create_run` accepts an explicit template version. The initiative use cases always pass the frozen one. A frozen version that no longer exists is refused, naming the template and the version.

#### Amended 2026-11-11 (initiative orchestrator-instance-guide)

- **Rule:**
  - **Codes.** A code is `{area}-{slug}`, lowercase `[a-z0-9-]`, unique across the registry. The areas are `template`, `spec` and `refusal`.
  - **The registry.** Each code is one entry of a single registry in `application/`, holding the code, a message template and an explanation paragraph. The code is also its page id, `errors/{code}`.
  - **The finding shape.** A finding is today's `ProblemError`, keeping `reason`, plus `code` and `guide`, where `guide` is the page id.
  - **Pre-flight.** Pre-flight `Line`s that come from a finding gain the same `code` and `guide`.
  - **Refusals.** Every refusal this initiative adds is a problem document carrying `code` and `guide`; refusals that exist before it keep their shape. That covers a save refused, a local-only action, a harness that cannot list its models and a bootstrap contract difference (PRD § 7, loud refusals).
  - **Generated pages.** The image build generates `guide/errors/{code}.md` from the registry.
  - **The test.** A unit test fails when a code is emitted that has no registry entry, and when the registry holds a code nothing emits.
  - **One function.** The template validation function stays one (AD-15); only its output gains fields.

### AD-16 — BMAD lives in the image and in `_bmad/`; skill folders are never committed

- **Binds:** FR-8, FR-14, FR-15
- **Prevents:** per-run installs; skill folders in target repositories; version skew between skills and scripts; a skill-name collision resolved by copy order
- **Rule:** The backend-api image pins one `bmad-method` version and copies the skill stubs **and the operator-authored skills in the repository-root `ia-agents-skills/`** (a folder to be created) into `~/.claude/skills` and `~/.agents/skills` (read by claude / codex+opencode) at image build *(ratified 2026-09-15, FR-14: the `skill:` dispatch form resolves against exactly these installed folders; a change to `ia-agents-skills/` ships by image rebuild, never per Run; the image build **fails** on a name collision between the stub set and `ia-agents-skills/` and writes `skills-manifest.json` — the union, per harness home; the `SkillCatalog` port exposes that manifest read-only, and pre-flight's installed-skill check reads exactly it, so `validate.py` stays pure)*; a target repository commits `_bmad/` (config, scripts, `custom/`) and its spec folders only, and git-ignores `.claude/skills/bmad-*`, `.agents/skills/bmad-*` and `.opencode/commands/bmad-*`. Pre-flight compares no repository with `BMAD_VERSION` and reads no `_bmad/_config/manifest.yaml`: the only skill rule it enforces is that a named `skill:` is in the catalog *(Operator ruling 2026-10-30: the method-version gate is removed for every plan; a plan that dispatches a BMAD skill on a repository with a missing or different manifest is not refused for it)*; `repository.clone_check.bmad_version` (default branch) is informational on the Repository row. The shipped template `repo-init@1` initialises or updates a repository (worktree `chore/bmad-init-{n}` → `bmad.install` → gitignore → commit → push → compare link).
- **Amendment** *(ratified 2026-11-11, initiative orchestrator-deploy-folder)***:** BMAD leaves the image; it reaches the harnesses only through the BMAD sample script. The image carries the `bmad-method` package at `BMAD_VERSION` in an image-only prefix (`/opt/bmad`, never a mounted path, the same pattern as `HARNESS_IMAGE_PREFIX`), installed at build by `scripts/harness/_common.sh::install_bmad_package` from that file's `BMAD_VERSION` default — no version literal and no `ARG` with a value in the Dockerfile (amended 2026-11-11 after gate 7, T-3: `test_dockerfiles.py` forbids a second copy of a pin); `release.env`'s `BMAD_VERSION` (AD-20 amended) equals that default, which a deployment test checks; the build no longer installs BMAD stubs into any harness home. BMAD reaches the harnesses only through `bmad/install.sh` (the BMAD sample script, a product file), run by the setup runner (AD-28) at install, upgrade and on demand when `setup/bmad.choice` reads `installed`, never at container start. The script installs from `/opt/bmad` (no network), first removes the BMAD entries its previous run recorded, then records what it installed, so a release that drops a BMAD skill removes it. Names starting `bmad-` are reserved to BMAD. The image still installs `ia-agents-skills/` at build and the boot-time operator sync stays (product files, not a script). The collision check between BMAD and `ia-agents-skills/` moves to (a) a test of the deployment gate (AD-31) that installs BMAD at `BMAD_VERSION` into a scratch home and fails on a shared name, and (b) the setup runner at run time (AD-28). `skills-manifest.json` stays one per harness home and is rewritten by the setup runner and by the boot sync; the `SkillCatalog` port takes the harness. `GET /api/v1/version` keeps `bmad_version` (the release pin — what `repo-init` installs into repositories) and adds `bmad_installed` (the version the last BMAD run recorded, `null` when removed). The readiness fixture and the `bmad.install` step kind install from `/opt/bmad` too. The repository side of AD-16 is unchanged.

### AD-17 — Frozen anchors are checked deterministically after every agent attempt, against a SHA taken after the WIP commit

- **Binds:** FR-10, FR-16, NFR-2; GUIDELINES §2.5.2, §2.5.4
- **Prevents:** an agent editing the spec, the constitution or existing tests to make a gate pass; operator edits false-parking; a vacuous commit-guard check
- **Rule:** Protected paths per Run: `{spec_folder}/SPEC.md`, `{spec_folder}/stories.yaml`, `{initiative_folder}/epics.yaml`, every `AGENTS.md` (creating one is a hit), and every file matching `repository.test_globs` (default `tests/**`, `**/*.test.*`, `**/*.spec.*`) that existed at the **story frame's first attempt** (`Git.list_files(frame_first_start_sha, …)`, recorded on the frame's first `attempt`); files the agent added inside the frame stay editable on its later attempts; modifications and deletions of the frozen set are hits. Every check covers **agent ranges only**: `attempt.start_sha` is HEAD after the WIP and prepare commits (AD-9), `attempt.end_sha` is HEAD when the harness exits (both recorded by `mark_started` / `mark_finished`, AD-8), and `rules/protected_paths.check(diff_names(start_sha, end_sha) ∪ uncommitted)` never sees an operator `spec: operator edit` or an orchestrator commit. It runs in the `agent` executor after the harness exits and before routing (hit → `status: error, park: protected_path`, reason lists the files), and in the `git.commit` executor over the union of the frame's agent ranges plus the uncommitted tree. Files in `run.accepted_paths[]` (written by `continue` on `protected_path`, with the attempt) are excluded from every later check in the same story frame; the list is copied into `gate_record` and `trajectory`. The frozen test set is `frozen_test_files` of the frame's lowest-`n` attempt that has a `start_sha`. A hit is never re-executed automatically.
- **Amendment** *(ratified 2026-11-01, senior unblock)***:** Takes effect only once the Operator has amended hard rule 1 in `AGENTS.md`. A senior may add existing test files to `run.accepted_paths`, by naming them at a `blocked` consult or by accepting a `protected_path` hit on tests after reading the diff, when the story being executed requires the behaviour change; the gate record names the senior and the reason. An anchor hit other than a test file is never consulted. Every check and `walk_frame` read attempts with `role = agent` only, so `session` commits are outside the agent ranges and reach a person through AD-23's close instead.
- **Amendment** *(initiative orchestrator-initiative-steps, 2026-11-22; owner ruling R1)***:**
  - In a Run whose template is `interactive`, a path a `conversation` row declares in `writes` is not protected, as long as it lies under `{initiative_folder}/{slug}/`. That holds for the row's turns and for the `git.commit` that follows it.
  - Every other anchor stays protected, and so does every test-glob file and every path outside the folder.
  - **The close check.** On `step_close`, the effect runs `session_end`'s anchor diff from the session's first `start_sha`. A hit outside the row's `writes` re-parks the row `protected_path` with the list. Her `continue` with `accepted_paths` is the existing way past it.
  - Owner ruling R1, 2026-11-22 (§ 8).
  - Matching (step 6, 2026-11-22): writes entries are relative to {initiative_folder}/{slug}/ (Run inputs initiative_folder and slug), matched segment by segment with fnmatch; in an interactive Run every SPEC.md, stories.yaml, epics.yaml and AGENTS.md is an anchor wherever it sits.
- **Amendment** *(issue #120, 2026-12-31; Operator ruling)***:**
  - The rule holds for every `agent` and `git.commit` row, inside a loop or outside one. A row outside a loop has no frame: its anchors are the Run's. Which test files are frozen for such a row is not decided here.
  - In an `auto` Run, a path an `agent` row declares in `writes` is not protected for that row, nor for the next `git.commit` row, inside a loop or outside one. Paths are compared exactly. Only an agent row that ran counts, and the declaration ends at that commit.
  - In an `interactive` Run an `agent` row's `writes` exempts nothing: R1 names `conversation` rows only.
  - Shipped use: `repo-init`'s `context` row writes the repository's `AGENTS.md`, which the Operator reviews at the `context-review` checkpoint.

When an `agent` row declares `workdir` (AD-9), one attempt spans **two trees and both are checked** *(ratified 2026-09-23, hub-Run initiative workflow)*. In the workdir's repository: `attempt.start_sha` / `end_sha`, the WIP and prepare commits, `frozen_test_files`, and the deterministic protected-path check, with `repository.test_globs` applied to workdir-relative paths, so a submodule's own `tests/**` is what is frozen for that frame. At the Run worktree root, over the same attempt: the hub anchors — `{spec_folder}/SPEC.md`, `{spec_folder}/stories.yaml`, `{initiative_folder}/epics.yaml`, every `AGENTS.md`, and the hub's own frozen test files — checked over the root's agent range, recorded on the attempt beside the workdir pair as `root_start_sha` / `root_end_sha` (the worktree root's HEAD at the same two moments) union the root's uncommitted tree, which keeps "agent ranges only" exact in both trees. A workdir agent that edits a hub test file or a hub anchor is a hit; so is a hub agent (no `workdir`) that edits a file inside a submodule — the root range reports the gitlink, and `Git.status` of each initialized submodule — enumerated read-only, never through `submodule_update`, which writes (AD-14, H6) — reports that submodule's own files, so the check reads submodule-relative paths instead of stopping at the pointer. Either tree's hit parks `protected_path` with the offending paths named in the tree they were found in, and `run.accepted_paths[]` excludes by the same spelling.

### AD-18 — Tests are layered, fakes are shared, and the gates are checkable

- **Binds:** all epics; GUIDELINES §1.6, §1.7, §5
- **Prevents:** unit tests needing Postgres or a harness; each epic inventing its own doubles; E2E suites coupled to each other; a "TDD" rule nobody can check
- **Rule:** Backend unit tests use only in-memory implementations of the ports, one fake per port in `tests/unit/fakes/`, and drive use cases directly. `tests/e2e/` hits a running compose stack over HTTP (httpx scenarios + Schemathesis from `/openapi.json`). web-client: Vitest for units, Playwright in `tests/e2e/` against `astro preview` with backend-api stubbed by route handlers or the real stack (`E2E_BACKEND=real`). Checkable gates: every `src` module has a test module; `domain/` and `application/` rules (`rules/`, `steps/agent.py`, status machines, `signal_run`, `apply_step_result`) have 100 % branch coverage; changed lines ≥ 90 % covered; CI order lint → unit → e2e-api → e2e-ui. "Tests first" is the working convention of `bmad-build-auto`, stated in AGENTS.md and reviewed, not machine-enforced.

### AD-19 — Trajectory capture is a table, written once per done Story

- **Binds:** FR-16, FR-28; GUIDELINES §10
- **Prevents:** a filesystem write path; records edited later
- **Rule:** When a Story's `build` row is `done` and its `verify` row is `done` or `skipped`, `record_trajectory` inserts one append-only `trajectory` row (run, story, harness, model, agent attempts, gate results, cost, story-file snapshot, start SHA → end SHA). `GET /projects/{id}/trajectories.jsonl` exports; nothing updates or deletes rows.

### AD-20 — Configuration is the environment; `.env.example` is its contract

- **Binds:** NFR-4, NFR-7; every deploy
- **Prevents:** config files with divergent keys per component; secrets in compose files
- **Rule:** Both components read configuration only from environment variables through one typed settings module (`pydantic-settings` / `astro:env`). `.env.example` at the repo root lists every variable with a comment; adding a variable without updating it fails `make lint`. *(Amended 2026-12-21, initiative orchestrator-garden-dashboard: Garden (`dashboard/`) reads its own through `astro:env` and lists them in `dashboard/.env.example`, checked by its own `check-env` in `make lint`.)* Harness config files under `AGENT_HOME` are generated by `scripts/harness/<name>.sh configure` from the same variables at container start, never edited by hand. Host-side LiteLLM (`model_list`, `LITELLM_OTEL_V2=true` + `langfuse_otel` callback, local models as `openai/<alias>` with `use_chat_completions_api: true`) and oMLX are documented in `host/README.md` + `host/litellm.config.yaml`, outside compose.
- **Amendment** *(ratified 2026-11-11, initiative orchestrator-deploy-folder)***:** the configuration contract is `.env.example` plus `release.env`. Release pins — `BMAD_VERSION`, `DBOS_APPLICATION_VERSION`, `CLAUDE_CODE_VERSION`, `CODEX_VERSION`, `OPENCODE_VERSION`, `LANGFUSE_OPENCODE_PLUGIN_VERSION` — have their values in `release.env`, a product file. backend-api reads `env_file: [release.env, .env]`, so a value the client sets in `.env` overrides the release's and `doctor` and `upgrade` report each override. The image tag is written literally into `docker-compose.yml` by the release change (no `IMAGE_TAG` interpolation). Every release pin stays declared, commented, in `.env.example`, so hard rule 8 holds as written. The env-contract check (`make lint`) reads both files; that `VERSION`, the compose image tags and `release.env` agree is a deployment test (AD-31, amended 2026-11-11).

### AD-21 — Consults and sessions are attempts with a role; only `agent` attempts are resumed *(ratified 2026-11-01, senior unblock)*

- **Binds:** SPEC-senior-unblock CAP-1, CAP-2, CAP-3, CAP-7
- **Prevents:** the senior's session being resumed instead of the original agent's; a second billing, logging or tracing path; senior work counted in AD-17's agent ranges
- **Rule:** `attempt.role` is `agent | consult | session`, `NOT NULL` default `agent`. Spend, logs, traces and the attempts table read every attempt whatever its role. `previous_attempt`, `latest_attempt_for_run` when deciding `reply_available`, retry counting, archive numbering and every AD-17 range read `role = agent` only: a row's latest through `get_latest_agent`, the run-scoped read through `latest_for_run`, which returns `agent` attempts only, and every list through the domain filter `agent_attempts`. `_close_attempt` keeps reading the row's newest attempt of any role.

### AD-22 — A consult runs in the walker's existing loop, fails closed, and leaves the tree untouched *(ratified 2026-11-01, senior unblock)*

- **Binds:** SPEC-senior-unblock CAP-1, CAP-2, CAP-3
- **Prevents:** a crash losing a half-done consult and resume; a changed walker sequence; model output being interpreted; a senior editing the worktree
- **Rule:** DSL key on an `agent` row: `consult {model, harness?, skill, on, timeout_min?, prompts {dispatch, answer}}`, with `on` a subset of `blocked | protected_path` and `harness` defaulting to the row's. A `run` row's `on_fail {redispatch, max, consult}` declares the `verify_failed` consult. A row without it never consults. `agent_tail`, in a new module, returns `StepResult.consult {kind}` in place of the park when the row declares that kind and `step_run.consults` has no entry for it; `apply_step_result` records `consult` (actor `machine`), marks the entry, and requeues the row through `retry`'s transition. The re-run opens a `consult` attempt instead of dispatching. The senior writes its decision to `{tree}/.orchestrator/consult/{seq}-{n}.decision.md`, a self-ignored folder in the dispatch tree; the offer first sweeps both trees into a WIP commit, so the unchanged-tree check compares HEAD and status of clean trees, and `rules/consult.py` reads it: `status: answer | accept | escalate`, `reason`, and `approved_files` or the answer text. `answer` writes gate event `senior_answer` (actor `senior`) and requeues, and the next `agent` attempt delivers it by session, using `consult.prompts.answer`. `accept` writes `accepted_paths` and re-enters `re_check` with no dispatch. Anything else fails closed to the original park with the senior's reason added: `escalate`, a missing or unreadable file, a non-zero exit, no remaining budget, an approved path that is an anchor, or any change in either tree's HEAD or status, which also names the files. One consult per row per stop kind, for the life of the row. Consults never run on `budget`, `checkpoint`, `misconfigured`, `plan_stale`, `dependency`, or an anchor hit. The walker's sequence is unchanged, so `DBOS_APPLICATION_VERSION` is not bumped.

### AD-23 — An Operator session is a locked, turn-based attempt series outside the walker *(ratified 2026-11-01, senior unblock)*

- **Binds:** SPEC-senior-unblock CAP-7
- **Prevents:** two writers in one worktree; a web request waiting on an agent; turns lost on restart; a session changing a status
- **Rule:** A session exists only between `session_start` and `session_end`, on the parked row, so a `dependency` stop offers none. While `run.senior_session` is true, every signal but `session_end` and `cancel` is refused, chat replies included, and `POST /runs/{id}/session/messages` refuses with 409 while a turn runs. Each message is one `session` attempt run by a durable workflow through a new `Engine.enqueue_session_turn(run_id, attempt_id)`, on its own queue, never inside the walk. A turn resumes the newest `session` attempt started after the Run's last `session_start` record, otherwise it starts a new harness session with `scope`'s context: story, epic or Run. After each turn its changes are committed as `session: turn {n} (orchestrator)` in each tree the Run spans. `session_end` diffs from the session's first `start_sha` and lists every anchor changed, tests excluded: an Operator's test edit in conversation is declared under hard rule 1.
- **Amendment** *(initiative orchestrator-initiative-steps, 2026-11-22)***:**
  - **Opening.** On a `conversation` stop, the session opens by itself: the machine writes `session_start` with `scope: step` in the same unit of work as the park. `SessionScope`, `scopes_at` and the API enum gain `step`.
  - **Skill.** The opening line names the parked row's `with.skill`, plus `with.persona` when the row has one. A row with no skill keeps `OPENING_SKILL = "senior-session"`. The same rule gives a `merge_conflict` stop the merge row's own skill (AD-37).
  - Skill by name or path (owner B7, 2026-11-22): a with.skill holding / is a repository path and is named by it; a bare name the harness catalog does not list fails the turn.
  - **Queued messages.** A message posted while a turn runs is a `session` attempt with `status = queued` and `started_at` set at post time, as today. Order is the attempt's `n`. Each post enqueues its own turn at once, under the Run's session partition, and nothing else dispatches. On a `conversation` stop the post is never refused with 409. On the senior session the 409 stays.
  - **Signals.** While a conversation session is open, `cancel` and `skip_step` with `forced` are accepted besides `session_end`. Each one first kills the running turn's process group. After a forced skip, the walk executes the next row only once every `session` attempt of the Run has ended (`ended_at` set): the killed turn's own workflow commits and closes its attempt, and the walk waits for that. `cancel` ends the walk and waits for nothing, as today (gate item 4, § 10). Queued turns of the row then close `error · step skipped` (or `· Run cancelled`), and their messages stay shown.
  - **Restart.** `POST /runs/{id}/session/retry` re-dispatches the last failed turn, resuming the same harness session (FR-13). It goes into the contract. It gets no MCP tool, because remote conversation is a PRD non-goal.
- **Amendment** *(Operator ruling, 2026-11-27, MCP initiative tools)***:** The non-goal above is reversed: the Operator's own agent, connected over MCP, speaks for her in an initiative's conversation steps. `GET /runs/{id}/session`, `POST .../session/messages` and `POST .../session/retry` get the MCP tools `get_session`, `post_session_message` and `retry_session`, and the initiative actions get `list_initiatives`, `get_initiative`, `create_initiative`, `cancel_initiative` and `start_next`, each one call through the published contract (AD-34). `POST /initiatives/{id}/reopen` keeps no tool: she reopens on the board. `post_session_message` stores every message with the fixed prefix `[the operator's agent] `, so the transcript, the step log and the board show who sent it; no column or migration is added. `wait_initiative` is composed in the MCP layer, a poll of `GET /initiatives/{id}` (2 s, at most 120 s) against a digest of what the agent acts on; no REST route is added. Her agent never does a step's work: the step persona does, and sequence, step files, gate, merge and build stay the orchestrator's. Guide page `initiatives/drive`.

### AD-24 — A stop has an identity, and a stale answer is refused *(ratified 2026-11-01, senior unblock)*

- **Binds:** SPEC-senior-unblock CAP-4, CAP-12
- **Prevents:** an answer written for one stop being applied to the next
- **Rule:** `run.park_seq`, `NOT NULL` default 0, increases by one in `park_run` and is returned by every read model that offers a signal. `Signal.stop` is optional in the API. When present and different from `park_seq`, `signal_run` answers 409 naming the current stop and writes nothing. When absent it behaves as before. The web-client, the kit skills and `chat_poll` always send it.

### AD-25 — Chat is one port, per Project, reconciled by one job *(ratified 2026-11-01, senior unblock)*

- **Binds:** SPEC-senior-unblock CAP-10, CAP-11, CAP-12
- **Prevents:** per-platform logic in use cases; inbound exposure; posting inside a transaction; a reply reaching the wrong Run; automatic reposts
- **Rule:** `domain/ports/chat.py`: `ChatChannel {post(text, mentions) -> ThreadRef, reply(thread, text), replies_since(thread, cursor) -> [Reply{id, author_id, mentions_bot, text}], probe()}`; adapters in `infrastructure/chat/{slack,mattermost}.py`, and only they call HTTP. `project_channel`: `provider (slack | mattermost), base_url, channel_id, token_enc, allowed_users [{id, handle}], metadata_only`, with no row meaning `off`. `chat_thread`: `run_id, park_seq, ref, cursor, state (posting | open | closed | failed), error, last_reminded_at`, unique on `(run_id, park_seq)` and on `ref`. One scheduled job, `chat_poll`, every `CHAT_POLL_SECONDS` (default 30), does all of it for Projects with a channel: post a thread for a `needs_you` Run with none at its `park_seq`, writing `posting` first; read replies of `open` threads; send reminders each `CHAT_REMINDER_HOURS` (default 4); close threads whose Run has left that stop. A failed post, or a `posting` row found after a restart, becomes `failed`, shows on the Run page, and is never reposted automatically. A reply counts only if the thread is open, `author_id` is allowed, `mentions_bot` is true and the Run is on that `park_seq`; `signal_run(answer, actor=chat, stop=park_seq)` and the thread's closing commit in one unit of work. Only stops admitting `answer` take thread replies; the rest link to the Run page. The instance webhook (`Notifier`) stays as it is. Slack uses `chat.postMessage` and `conversations.replies`; Mattermost uses `POST /api/v4/posts` with `root_id` and `GET /api/v4/posts/{id}/thread`.
- **Amendment** *(2026-11-02, lead review of story 3-1, within AD-25; awaits Operator ratification)***:** `Reply{id, author_id, mentions_bot, text, cursor}`, where `cursor` is the adapter's opaque position just after that reply; `replies_since(thread, cursor)` returns, oldest first, the replies after it (`None` = from the start), excluding the root and the bot's own posts; `post` takes `ChatUser{id, handle}` mentions so each adapter renders its own syntax. The Mattermost adapter pages a thread explicitly (`perPage=200`, `direction=down`, `fromCreateAt` and `fromPost`) rather than relying on `perPage=0`.
- **Amendment** *(2026-11-02, lead review of story 4-1, within AD-25; awaits Operator ratification)***:** `Reply` gains `body`. `replies_since` excludes system, webhook, bot and plugin posts. `chat_thread` gains `park_kind`, `provider` and `channel_id` at posting, and a thread off the Project's current channel is not read. Only a `blocked` stop takes thread replies; a `checkpoint` stop, where `answer` means *Reject with a reason*, links to the Run page. A reply's checks and its `answer` share one unit of work that locks the Run, then the thread. Each scheduled job runs in its own `contextvars.Context`, so a recovered run never skips a `send` by step number.

### AD-26 — Templates load from two folders through one seed path; the operator's folder wins *(ratified 2026-11-06, initiative orchestrator-client-kit)*

- **Binds:** backend-api (start-up seed, reload, template reads), `deploy/docker-compose.yml`, both `.env.example`, web-client template page
- **Prevents:** a second loader or parser; a web save silently outliving the file; an invalid file stopping the instance; a removed file deleting versions; the UI guessing provenance
- **Rule:** `TEMPLATES_DIR` (the image's shipped set, unchanged) and `OPERATOR_TEMPLATES_DIR` (a host folder mounted read-only; blank = off) are read only by `infrastructure/templates_loader.py`, behind a `TemplateFolders` port in `domain/ports/`. Start-up runs the **shipped pass** then the **folder pass**; `POST /api/v1/templates/reload` runs the folder pass alone, in one unit of work, and never touches the engine. Shipped pass: today's rule (stored when the hash is new to every stored version of the name; an invalid shipped file stops start-up). Folder pass: each `*.yaml` directly under the folder, in name order; stored as the next version when it validates, its stem equals its `name:`, it strands no unpinned caller (`check_callers`, as a web save), and its hash differs from **that name's latest version**; a file that cannot be read, does not validate, mismatches its stem or strands a caller is refused and reported with its errors, never raised; refused files are retried in rounds until a round stores nothing, as the shipped pass retries; nothing is ever deleted. The port reports each file's read failure and whether the configured folder exists; a file's own problem is never raised, while the domain `Conflict` a concurrent save causes and any error a port raises (e.g. a database fault) propagate; at start-up only `Conflict` is caught. Every stored version records `source ∈ {shipped, folder, saved}` (null for rows older than the migration). Template reads expose `in_folder` — a readable `*.yaml` of that stem is in the folder now, valid or not — and the web-client renders its notice from that field alone.

### AD-27 — The deploy folder is split by a shipped manifest; an upgrade writes only what the manifest names *(ratified 2026-11-11, initiative orchestrator-deploy-folder)*

- **Binds:** `deploy/` (the folder `kit bootstrap` extracts), `install.sh`, the release build, the kit's `orchestrator-admin` skill
- **Prevents:** a client file overwritten or deleted; product files left stale (production's `VERSION`); an upgrade that assumes git
- **Rule:** `product-files.json` at the folder root lists every product path with its `sha256` and a role: `product` (replaced on upgrade) or `seed` (written only when absent, then the client's). **Every path the manifest does not name is a client file**, so whatever the client adds is never touched. An upgrade extracts the target release's folder from its own image into `.upgrade/{ts}/staged/`, and only then, under the hold (AD-30): replaces each `product` path (the previous copy moved to `.upgrade/{ts}/previous/`; a copy whose hash differs from the old manifest is listed as locally edited); moves to `previous/` each product path the new manifest no longer names; writes each `seed` path that is absent. A folder with no `product-files.json` is refused by `upgrade`, pointing at the migration section of the README. Shipped example workflows live in `templates/shipped/` (product); the loader reads only `*.yaml` directly under `templates/` (AD-26 unchanged), so nothing there loads; the upgrade lists every example whose content changed and whose stem the client holds in `templates/`, and every new example. *(Amended 2026-11-11, owner on D-2.)* The product deploys and upgrades the orchestrator only: the folder holds no LLM platform. `deploy/llm-platform/` stays in the repository as a public starter (the development `Makefile` and the member `AGENTS.md` point at it), is excluded from the `kit bootstrap` archive and from `product-files.json`, and the README points the client at it on GitHub at the release's tag. A client who keeps a platform folder inside the orchestrator folder keeps a client path the upgrade never reads.

### AD-28 — Scripts run in a one-shot setup container that sees the harness asset folders and nothing else *(ratified 2026-11-11, initiative orchestrator-deploy-folder)*

- **Binds:** `deploy/docker-compose.yml` (service `setup`), `scripts/setup/run.sh` (new), `scripts/harness/<name>.sh` (`ASSET_DIRS`), `install.sh`
- **Prevents:** client code reading the instance's secrets or the harness logins; a script run at container start; a client skill silently replacing a product skill; skills changed under a running agent
- **Rule:** Service `setup` (compose profile `setup`, the release's backend-api image, entrypoint `/app/scripts/setup/run.sh`) is started only by `install.sh` (`install`, `upgrade`, `setup`, `setup --reset`), never by backend-api's start. It has no `env_file`; its environment is `PATH`, `HOME`, `AGENT_HOME`, `BMAD_VERSION`, `ORCH_SETUP_TRIGGER`, `ORCH_RELEASE`. It mounts, read-write at their real paths under `HOME`, the `agent-home` subpaths each harness script declares as `ASSET_DIRS` (its skills, agents and commands folders) plus `.orchestrator/`; `./setup` and `./bmad` read-only; `./logs/setup` read-write. It is attached to its own network, not the stack's. It does not mount the harness configs, the harness logins, `work`, `.env` or any other path of the folder. Phases, in order: (1) BMAD, when the choice is `installed`; (2) each executable `setup/*.sh` directly under `setup/`, in name order, each with a timeout, each bracketed by a digest of every product-owned entry (BMAD's record, the image's `ia-agents-skills/` names, the `bmad-` prefix) — a changed or added product-owned entry is a **clash**: restored from the copy taken before that script, and the script reported failed with the entry named; (3) the operator skills from the image; (4) `skills-manifest.json` per harness; (5) the record `.orchestrator/setup-run.json`. A failed script fails only itself; later phases run and the instance stays up. `setup --reset` first empties those asset folders and BMAD's record, then runs every phase; nothing outside the mounted subpaths exists for it, so the harness logins are kept by construction. The runner requires a held hold (AD-30) or a stopped backend-api, and Docker Engine ≥ 26 for volume subpaths (`doctor` checks it).

### AD-29 — One catalog per harness; every reader names the harness; failures show where the owner looks *(ratified 2026-11-11, initiative orchestrator-deploy-folder)*

- **Binds:** `domain/ports/skill_catalog.py`, `infrastructure/skill_catalog.py`, `application/preflight/lists.py`, the `agent` kind's skill refusal, `session_checks.py`, `GET /api/v1/harnesses`, `install.sh doctor`
- **Prevents:** a Run passing pre-flight on Claude's catalog while it runs on Codex; a failed script visible only in a log
- **Rule:** `SkillCatalog.installed_skills(harness)` reads that harness home's manifest. Pre-flight asks, per skill, the harness of the row that names it (a consult's own harness for a consult) and fails with `not installed: {skill} on {harness}`; the fix reads `./install.sh setup`, or `./install.sh bmad install` when the skill is BMAD's and the choice is `removed`. The `agent` kind's dispatch-time refusal and the session check ask the same way. `GET /api/v1/harnesses` adds, per harness, `setup {at, trigger, ok, failures[{script, reason}], skills}` read from the record, which the backend only reads. `install.sh doctor` adds a `setup` line (fail when the last run had a failure or no record exists) and a `bmad` line (installed version against the release pin, or removed by choice); the harness `doctor` verb checks that the catalog is readable instead of looking for `bmad-build-auto`.

### AD-30 — An upgrade or an on-demand setup runs under an instance hold that no working step stands against *(ratified 2026-11-11, initiative orchestrator-deploy-folder)*

- **Binds:** `application/use_cases/start_attempt.py`, `application/use_cases/session_turn.py`, `infrastructure/dbos/walker.py::_attempt_row`, a new `instance_hold` table, `GET /api/v1/queue`, two new endpoints, `install.sh`
- **Prevents:** an upgrade interrupting a working step; a step starting between the check and the restart; Runs lost across a release that changes the engine's step sequence
- **Rule:** A **working step** is a `step_run` in `running` (any kind) or a `session`/`consult` attempt not yet ended. `GET /api/v1/instance/activity` returns the working steps (Run id, label, path, kind, started at), the non-terminal Runs in the engine (status, park kind, queue reason), the hold and `dbos_application_version`. `POST /api/v1/instance/hold {ttl_seconds ≤ 3600, reason}` answers 409 naming every working step, under one row lock, and writes nothing; otherwise it writes the hold. `start_attempt` and a session turn's start read the hold under the same lock; while it is held the walker's existing `attempt_row` step waits without writing — no attempt, the row stays `queued`, no status token added (AD-8), no step added, so `DBOS_APPLICATION_VERSION` is not bumped (AD-6). The hold ends on `DELETE`, at its expiry, or at container start. The queue gains the reason text `held for upgrade`. `install.sh upgrade` and `setup` refuse when backend-api runs but the API does not answer, and need no hold when backend-api is not running. `upgrade` also compares the target `release.env`'s `DBOS_APPLICATION_VERSION` with the running one; when they differ and any Run is parked, queued or blocked in the engine, the upgrade is refused and names them (owner, D-1).

### AD-31 — Deployment tests are their own quality gate, separate from the development gates *(ratified 2026-11-11, initiative orchestrator-deploy-folder; owner on B-2, 2026-11-11)*

- **Binds:** `deploy-tests/` (new, repository root), `scripts/test-deploy.sh` (new), `Makefile` (`test-deploy`), `.github/workflows/deploy.yml` (new), `.github/workflows/release.yml`, every epic of this initiative
- **Prevents:** deployment tests mixed into the code and feature gates; a Run executing install, upgrade or setup code; a release cut on an untested deployment
- **Rule:** A **deployment test** is a test whose subject is the deploy folder (`deploy/` minus `deploy/llm-platform/`), `install.sh`, the setup runner (`scripts/setup/`), the BMAD sample script, the release files (`release.env`, the compose image tags, `product-files.json`, the `kit bootstrap` archive) or a stack started from them. Every deployment test lives in `deploy-tests/` — `deploy-tests/unit/` (no Docker: scripts on scratch folders, `install.sh` with stubbed `docker` and `curl`, file and archive checks) and `deploy-tests/stack/` (throwaway stacks, hub AD-5) — and runs only through `scripts/test-deploy.sh`, i.e. `make test-deploy` (`make test-deploy-unit`, `make test-deploy-stack` for one level). No other target calls it: not `make lint`, `make test`, `make openapi`, `make coverage`, `make e2e`, `make durability`, not `ci.yml`, and not any Run's `install`, `test` or `quality_gate`. No dispatched agent runs it either. `.github/workflows/deploy.yml` runs `make test-deploy` on `workflow_dispatch` (on demand, e.g. at the end of a development cycle before a release) and on pull requests and pushes to `main` that touch: `deploy/**` except `deploy/llm-platform/**`, `deploy-tests/**`, `scripts/test-deploy.sh`, `scripts/setup/**`, `scripts/harness/**`, `scripts/readiness_fixture.sh`, `scripts/bundle.sh`, `backend-api/Dockerfile`, `backend-api/docker-entrypoint.sh`, `ia-agents-skills/**`, `VERSION`, `.github/workflows/deploy.yml`. *(Amended 2026-11-11 after gate 7, T-1/T-2.)* Of the existing tests, the three that **execute** `install.sh` (`test_deploy_install.py`, `test_install_admin.py`, `test_install_verify_docker.py`) move to `deploy-tests/unit/` with their assertions unchanged; the one import line between them (`test_install_verify_docker.py` → `test_install_admin`) becomes `from test_install_admin import …`, which resolves because pytest's default import mode puts `deploy-tests/unit/` (no `__init__.py`) on the path, and the moved files keep importing `tests.unit.conftest` because `scripts/test-deploy.sh` runs `python -m pytest` from `backend-api/`. Existing tests that only **read** deployment files as text alongside the development stack and the image (`test_deploy_compose.py`, `test_deploy_env_contract.py`, `test_backend_image_docker.py`, `test_dockerfiles.py`, `test_compose_fails_closed.py`, `test_env_template_names.py`, `test_deploy_operator_templates.py` and the like) stay in `make test`, where other tests import their helpers; a story that changes what one of them pins revises it in place under member hard rule 1. Every **new** deployment test this initiative writes goes to `deploy-tests/`; none is added to `make test`. Tests of the image's start-up scripts (`scripts/harness/`, `docker-entrypoint.sh`, `readiness_fixture.sh`), of `deploy/kit/install.sh` (it installs the kit into a project, not the orchestrator) and of `deploy/llm-platform/` stay in `make test`. The env-contract check of AD-20 stays in `make lint`: it is the settings contract, not a deployment test. `release.yml` refuses a tag unless `deploy.yml` succeeded for that commit, as it already does for `ci.yml` (a release commit changes `VERSION`, so the workflow runs on it).

### AD-32 — One guide source per release; every served or generated copy is built from it *(ratified 2026-11-11, initiative orchestrator-instance-guide)*

- **Binds:** `guide/` (new, repository root), the backend image build, `/llms.txt`, `/guide/*`, MCP resources and prompts, `read_guide`, `deploy/README.md`'s shared sections, `make lint`
- **Prevents:**
  - a hand-made copy going stale (BR-3);
  - the README and the guide saying the same thing twice (BR-5);
  - a page claiming another release (AC-8);
  - two epics addressing a page differently.
- **Rule:**
  - **The source.**
    - The guide is Markdown under `guide/`.
    - A **page id** is the page's path under `guide/` without `.md`: lowercase `[a-z0-9-]` segments joined by `/`, for example `connect` or `errors/template-unknown-key`.
    - Each page opens with front matter:
      - `title`;
      - `kind: page | procedure`;
      - `audience: any | host`;
      - optional `readme: <section id>`.
  - **How a page is addressed.** The page id is the only address:
    - route `/guide/{id}.md`;
    - MCP resource `guide://{id}`;
    - `read_guide(id)`.

    A procedure's MCP prompt name is the id with `/` replaced by `.`, mapped by one function. One test fetches every id from the index over HTTP, as a resource and through `read_guide`.
  - **The build.**
    - The image build builds `guide/` into `guide-build/` beside `VERSION`, `errors/` included.
    - It writes the release from `VERSION` into each page's front matter as `release`.
    - It writes `guide-index.json`: every id in order, with title, kind and audience. `/llms.txt` follows the llmstxt.org layout and is rendered from that index.
  - **Pages the guide must hold:**
    - every procedure of the four retired kit skills (AC-6);
    - the connecting page, which states the one-token accepted risk (PRD § 7) and the one-time move from the beta.4 kit (AD-33);
    - "would a new workflow do it?" (BR-21);
    - the feature-request page (BR-22);
    - the host pages.
  - **Host pages.** Each page with `audience: host` carries the line "Local agent on the host or the user only" (BR-4, AC-9). A lint check enforces it.
  - **README shared sections.**
    - The README sections named by a page's `readme:` sit between `<!-- guide:{section id} -->` and `<!-- /guide -->` markers in `deploy/README.md`, and are generated from that page without its front matter.
    - `make lint` regenerates them and fails on `git diff`, the same pattern as AD-3.
    - Nothing between markers is edited by hand.
  - **Copies for harnesses without MCP (BR-12).** All three supported harnesses ship an MCP configuration (§ 1), so the set of such harnesses is empty and no copy is generated in this release. The mechanism is deferred (§ 8).
- **Amendment** *(initiative orchestrator-initiative-steps, 2026-11-22, decision B12)***:** The initiative procedure of the retired initiative-spec kit skill (initiatives/spec, initiatives/chain) is carried by the project's package in its hub repository (AD-39); the guide holds a pointer page for each and the package format page initiatives/package. Every other procedure of the four retired kit skills stays in the guide.

### AD-33 — the bootstrap is release-free, its contract is frozen and self-describing *(ratified 2026-11-11, initiative orchestrator-instance-guide)*

- **Binds:** the bootstrap template and its installer in `deploy/kit/`, the MCP `version` and `read_guide` tools, `VersionOut`, `/llms.txt`, `/mcp`
- **Prevents:**
  - an upgrade that forces a reinstall or stops a connected agent (BR-8, AC-2);
  - a secret in a project file;
  - two epics owning the `version` answer.
- **Rule:**
  - **Template and copy.**
    - `deploy/kit/` ships a bootstrap **template**. The installer renders it into a project, or into a harness home, as the **installed bootstrap**.
    - The deploy folder's `kit/` (a product path, AD-27) holds only the template and the installer, so an upgrade refreshes them and never holds client values.
    - The host agent's installed bootstrap is rendered from the same template (BR-10, AC-5).
  - **What the installed bootstrap holds:**
    - the instance address;
    - the optional web address (BR-11);
    - the **name** of the environment variable holding the token;
    - the MCP client configuration for its harness (from `deploy/kit/mcp/`);
    - the four rules of BR-13;
    - the contract number it was written for, `bootstrap_contract: 1`;
    - one instruction: call `version`, then read the guide index.
  - **No token value is written.** The installer never writes a token value anywhere. Today's write of the token into the project's `.env` is removed. The token is read from the variable the owner sets.
  - **No release string.** A test renders the template and fails if the result, or any file the installer writes, matches `\b\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?\b`.
  - **The frozen contract, C1:**
    - the `/mcp` path;
    - the tool `version`, whose answer carries:
      - `app_version`;
      - `bootstrap_contract: int`;
      - `guide: {index, page_url, resource}`, where `index` is the `/llms.txt` URL, `page_url` is the URL template `/guide/{id}.md` and `resource` is the URI template `guide://{id}`;
    - the tool `read_guide(id?)`;
    - `/llms.txt`.

    No release removes or renames any of these. A changed shape is a new contract number, with the old one still served. A contract test pins the C1 names and keys.
  - **How a contract difference is reported.** When `version`'s `bootstrap_contract` is above the installed one, the agent reports the difference, with its code and guide page, and continues.
  - **`kit_version`.** `kit_version` stays in `VersionOut` as `null`, so the beta.4 skills that read it still parse the answer.
  - **The one-time move.** A project on the beta.4 kit still stops at its first upgrade, because that kit's own skills hold the old version check. The connecting page gives that one reinstall. BR-8 holds for every upgrade after the bootstrap is installed.
  - **Who owns `version`.** The bootstrap epic alone owns `VersionOut`, the `version` tool's code and its description. The description loses "stop on mismatch".
  - **Retiring the kit skills.** The four kit skills leave `deploy/kit/skills/`; their content is guide pages (AC-6).

### AD-34 — the MCP surface is thin wrappers over the REST API; nothing reaches maintenance *(ratified 2026-11-11, initiative orchestrator-instance-guide)*

- **Binds:** `infrastructure/mcp/tools.py`, `facade.py`, the routers they call
- **Prevents:** a second implementation of a use case behind MCP; a remote agent able to upgrade, hold, restart or reconfigure (BR-20, AC-15); a web editor whose behaviour changes as a side effect
- **Rule:**
  - **New tools.** Each new tool calls exactly one REST operation, existing or new, through `InProcessApi`, the same way the 11 existing tools do:
    - `create_project` and `update_project` (variables included);
    - `add_repository`, `check_clone` and `init_repository`;
    - `validate_template`, `save_template` and `reload_templates`;
    - `list_models`;
    - `validate_spec_folder`;
    - `read_guide`.
  - **`read_guide`.** With an id it returns that page; with no id it returns the index. Any harness that can call MCP tools can therefore read the whole guide, whether or not it supports resources or prompts. This is what makes RP10 non-blocking.
  - **Saving a folder-held template (BR-17, AC-16).**
    - The REST save operation gains an optional precondition, `refuse_if_in_folder: bool = false`. When it is true and the template's name is in `folder_stems` (the live listing, as today; no origin column is added), the save answers 409 with code `refusal-template-in-folder`, the folder named and the guide id, and writes nothing.
    - `save_template` always sends the precondition.
    - The web editor does not send it, so its behaviour is unchanged.
  - **Secret variables (BR-16, AC-17).** Variables leave every route and tool masked, as AD-5 already requires, with no new flag. Every project variable is treated as secret.
  - **No maintenance from MCP.**
    - No tool calls a route that holds the instance, changes settings, harness pins, models or LiteLLM, or upgrades anything.
    - The tool table is checked against an allow-list of REST `operationId`s.
    - A unit test fails on any tool outside the allow-list.

### AD-35 — the model list names its source and never guesses; the spec-folder check is one pure function *(ratified 2026-11-11, initiative orchestrator-instance-guide)*

- **Binds:** `infrastructure/harness/models.py`, a new read in `infrastructure/gateway/`, `GET /api/v1/harnesses/{name}/models` (new), `POST /api/v1/spec-folders/validate` (new), `plan_run`, pre-flight, `/schemas/*.json`
- **Prevents:** a model list that silently falls back to a guess (BR-19); a pre-push check that disagrees with the launch check (AC-13); a format description that drifts from the checks (BR-3)
- **Rule:**
  - **The models answer, C4.** It reads `{harness, source: "litellm" | "configured" | "none", models[], note}`.
    - When `LITELLM_BASE_URL` is set, the backend reads `GET /v1/models` with `LITELLM_API_KEY`, server side, through the gateway port, cached for 60 s. The answer is the list visible to that key, with `source: "litellm"`.
    - `local` keeps `LOCAL_MODELS`, answered as `source: "configured"`.
    - Otherwise the answer is `source: "none"` with a `note` and the code `refusal-models-unlisted`.
    - A harness CLI becomes a source only after the **[experiment]** story shows that the pinned CLI lists its models.
    - The answer never uses `LITELLM_SPEND_KEY` (AD-5).
  - **The spec-folder check.**
    - `application/` gains one pure function, `check_spec_folder(files: Mapping[path, text]) -> list[Finding]`. It holds every spec-folder rule pre-flight and `plan_run` apply today, duplicate story ids included.
    - `plan_run` reads the files through the `Git` port at `origin/{branch}`, as AD-7 requires, and calls the function.
    - `POST /api/v1/spec-folders/validate` passes the request body's files to the same function.
    - A unit test runs one defective fixture both ways and compares the lists of codes.
  - **The format descriptions.**
    - `/schemas/workflow.json` is generated at build from the key tables `validate()` uses.
    - `/schemas/spec-folder.json` is generated from the models `check_spec_folder` parses.
    - Both are generated at build and never committed; a unit test in `make test` fails when a key of the tables is missing from the schema (`make lint` holds exactly five `uv` invocations, pinned by `test_makefile.py`).
    - No schema is written by hand.

### AD-36 — an initiative stores facts, never a status *(ratified 2026-11-22, initiative orchestrator-initiative-steps)*

- **Binds:** `domain/entities/initiative.py` and `initiative_advance.py` (new), their repository ports and tables, `use_cases/initiatives.py` (new), `rules/initiative_status.py` and `rules/attention.py` (new), the `run` columns below
- **Prevents:** a third status writer; an initiative status that disagrees with its Runs; two epics deriving "waiting for her" or the board column differently; a next workflow started twice
- **Rule:**
  - **`initiative` fields:** `id`, `project_id`, `repository_id` (the hub), `slug`, `name`, `first_message`, `sequence`, `round` (from 1), `cancelled_at`, `branch_cleanup_error`, `pr_merged_at`, `created_at`, `updated_at`. `sequence` is the package's sequence frozen at creation: for each entry, the qualified template name, its version and its step ids (FR-9). There is no status column.
  - **Slug.** A partial unique index `(repository_id, slug) WHERE cancelled_at IS NULL`. A refused create names the holder (FR-1). It is also refused while `branch_cleanup_error` is set.
  - **`run` gains** `initiative_id`, `initiative_round` and `initiative_position`. All three are nullable and set together. The partial unique index on the three is the idempotency of the advance: a second insert is a no-op that returns the existing Run.
  - **`initiative_advance`:** `{id, initiative_id, from_run_id, round, position, blocked_reason, consumed_at}`, unique on `(initiative_id, round, position)`.
  - **Writers.** Initiative fields change only in these, and each first takes `initiatives.get_for_update`, before any Run lock:
    - `create_initiative`;
    - `advance_initiative`, which does nothing when `cancelled_at` is set;
    - `cancel_initiative`, which cancels each non-terminal Run of the initiative through `signal_run(cancel)`, then deletes `spec/{slug}` through the `Git` port (a failure is recorded in `branch_cleanup_error`);
    - `reopen_initiative` (AD-37);
    - the `initiative_pr_check` job, for `pr_merged_at` only.
  - **The status** comes from one pure function, `initiative_status(initiative, runs, advances, mapping) -> {status, step, reason}`, rules applied in order:

    | Facts | Status |
    | --- | --- |
    | `cancelled_at` set | `cancelled` |
    | `pr_merged_at` set | `done` |
    | an advance not consumed, with `blocked_reason` | `waiting for her` (the reason) |
    | the latest Run `queued` or `running` | `running` (reason `waiting for a slot` while queued) |
    | the latest Run `needs_you` on `conversation`, attention `blocked` | `waiting for her` |
    | the latest Run `needs_you` on `conversation`, attention `your_turn`, `answering` or `queued` | `running` |
    | the latest Run `needs_you` on any other stop | `waiting for her` |
    | the latest Run `failed` | `failed` |
    | the latest Run `cancelled` and `cancelled_at` null | `failed` (reason `Run cancelled`) |
    | the build Run `done`, PR not merged | `running` (reason `waiting for the pull request merge`) |
    | anything else (an advance not consumed without `blocked_reason`, or the latest Run `done` and not the build Run) | `running` (reason `next workflow starting`) |

    The package's `status_map` maps only the current step file's word, and only while the Run is not parked. An unmapped word reads `failed` and names the word (FR-5). A failed turn sets attention `blocked`, so the initiative reads `waiting for her`, and the step's own badge reads `failed` (FR-13).
  - **Attention** comes from one pure function, `attention(run, rows, attempts)`, in `rules/attention.py`:
    - `answering`: a session attempt is running;
    - `queued`: an attempt is queued while another runs;
    - `blocked`: a failed last turn, or a step-file word in the row's `blocked` list;
    - `your_turn`: otherwise, on a `conversation` stop.

    The board's Run summary and the initiative detail both call it. Only `blocked` puts a Run in the Needs-you column (UX decision 6). Islands derive nothing (hard rule 4).

- **Amendment** *(initiative orchestrator-initiative-steps, 2026-11-22, after projection, EXPERIENCE § 3 and § 5.11)***:** the status table above is the amended one: a conversation stop with attention your_turn, answering or queued reads running, with attention blocked waiting for her; the build Run done with its pull request not merged reads running, reason waiting for the pull request merge; anything else reads running, reason next workflow starting. The initiative also keeps last_opened_at, a view mark no status reads.

### AD-37 — the initiative advances by its package's declaration, after the commit *(ratified 2026-11-22, initiative orchestrator-initiative-steps)*

- **Binds:** `use_cases/initiatives.py` (`advance_initiative`, `reopen_initiative`), the advance workflow and its start-up sweep, `create_run`, the `PullRequests` port (new), `package.yaml` (AD-39)
- **Prevents:** a poller; a lost advance after a crash; the sequence's order written into code; a build planned before `epics.yaml` exists; a merge started on a failed or skipped gate
- **Rule:**
  - **Durability.** After the commit that inserted an `initiative_advance` row, the writer enqueues the `advance_initiative` workflow. Container start sweeps every advance with `consumed_at` null and enqueues it again. The workflow runs:
    1. its reads (git, preflight, GitHub);
    2. at most one `create_run`, at the frozen version (AD-15, amended), with the AD-36 keys;
    3. `consumed_at`, set in the unit of work that inserts the Run.
  - **Branches.** The initiative use cases create the branches before `create_run`, so every Run attaches (`mode: attach`, AD-7) and never allocates a `-n` name:
    - `spec/{slug}` from `main`: at creation, and in a reopen when the branch does not exist;
    - `feat/{slug}` from `main`: after the merge.

    `mode: attach` on an existing branch is how a gate-fail round continues.
  - **The gate's verdict.** It is the gate row's routed word, stored on its attempt when the row ends: the package's `pass` and `fail` words both route `done`, and the row records the word and the owners list. The advance reads that stored result, never git. It does not read the spec Run's status either: a spec Run can be `done` with a failed gate.
  - **The transitions:**
    - **Spec Run done**, verdict in `gate.pass` → run the existing preflight of the build template, the first `auto` entry after the spec Run's entry in the sequence, against `spec/{slug}`:
      - it passes → create the merge Run;
      - it fails → treat it as a `fail` owned by the tech step.
    - **Spec Run done**, verdict in `gate.fail` → increment `round` and create a spec Run with `round_steps` = the owners, in sequence order (FR-15). Each owner's first turn is its defects.
    - **Merge Run done** → create `feat/{slug}`, then the build Run with the project's run defaults (FR-18, FR-20). With no default budget, the advance stays unconsumed with `blocked_reason = no project budget`. The use case that sets `default_budget_usd` retries every blocked advance of the project after its commit.
    - **Build Run done** → nothing is created. The `initiative_pr_check` job (`schedule`, AD-6) asks the new `PullRequests` port, a GitHub adapter that uses `GITHUB_TOKEN` on the backend only (hard rule 5). For each `(repository, branch)` in the build Run's `compare_urls`, it checks whether a pull request with head `feat/{slug}` was merged. When all of them were, it sets `pr_merged_at` (FR-6). If GitHub cannot be read, nothing changes and the job logs `GitHub unreadable`; the initiative's status and reason do not change.
    - **Any Run failed or cancelled** → nothing is created. The status function reads it.
  - **`reopen_initiative(step_id, reason)`** is the restart and reopen path (FR-5, FR-19, and FR-13 after a failed Run). It cancels the non-terminal Run, increments `round`, creates or attaches `spec/{slug}`, and creates a spec Run with `round_steps` = `step_id` plus every later conversation step of the sequence not yet done in the initiative, in sequence order, and `reason` as the first turn of each step of the round. The gate, the merge and the build follow as above. FR-19: she decides that a build stop is a spec defect, by her action "reopen step …" on the initiative page; the senior's judgment is not built.
  - **The merge Run** is a `walk`-lane Run on the hub's `main` (`mode: attach`). Its template is `interactive`, for AD-14's `allow_default_branch` and the merge-conflict conversation, and holds no `conversation` row, so it walks in the `walk` lane (AD-12, amended). Every merge of the repository walks there, so they serialize on one partition (FR-17, AD-12). The accepted cost: a merge parked on `merge_conflict` holds one `MAX_ACTIVE_RUNS` slot while she talks to the merge agent (gate item 5, § 10). Its template, in order:
    1. the out-of-folder check, a `shell` row that fails naming each path outside `{initiative_folder}/{slug}` (FR-16);
    2. the agent merge row;
    3. `git.merge`;
    4. `git.push` with a declared `retry` that syncs first (hard rule 7 as the owner revised it, written into the member `AGENTS.md` by epic 8 story 3, gate item 3, § 10), and `allow_default_branch: true`, which AD-14, amended, accepts only in an `interactive` template *(issue workflows, 2026-12-25; pending the Operator's ratification: hard rule 7's list of automatic repetitions is unchanged — `pr.merge`'s wait for the checks of a pull request is a bounded wait inside one attempt, not a retry of a failed command, AD-9 amended)*;
    5. `git.branch_delete` of `spec/{slug}` (new kind, AD-9, logged per AD-40).
  - **A merge conflict** the agent cannot resolve parks `merge_conflict`. On a Run with `initiative_id`, the machine opens a `scope: step` session with the merge row's skill (AD-23, amended). She talks to the merge agent, and the resume is `continue`, not `retry`, so its work is kept. The held `main` partition is accepted: other merges wait (FR-17).
- **Amendment** *(issue #53, 2026-12-24; pending the Operator's ratification)***:** In the default package's merge template, items 1 and 2 are one deterministic `shell` row and there is no agent merge row. The row reads `origin/{base}` and `origin/spec/{slug}` only, which the engine fetches before it; it fails naming a missing ref or each path `spec/{slug}` changes outside `{initiative_folder}/{slug}/` (item 1's rule, unchanged), and its `git merge-tree` trial only reports, since a conflict can then only be inside the folder, which `git.merge` parks. An agent holds no git credential (AD-5) and the base clone is blobless (AD-14), so an agent trial merge could fail on a fetch it is not allowed to make. With no agent row before `git.merge`, the `merge_conflict` session opens with the instance's `senior-session` skill.
- **Amendment** *(issue #111, 2027-01-02, approved by the Operator)***:** The `initiative_pr_check` job also reads what the build Run pushed: the Run's record for the repository root (`base_tip`, `head_pushed`). That read can only hold back a merged mark, never set one. When the build pushed no commit (`base_tip` equals `head_pushed`), the job still asks `PullRequests.merged` and skips only the `contained` fallback, which reads a branch at the base tip as merged.

### AD-38 — a conversation step closes on her word, attested by the agent, and on the step file *(ratified 2026-11-22, initiative orchestrator-initiative-steps)*

- **Binds:** `steps/conversation.py` (new), `session_dispatch.py` (turn start and turn end), the hub package's `prompts.close`
- **Prevents:** a step file that closes a step without her word; a stale or replayed close; two readings of "she said we're done"
- **Rule:**
  - **First execute.** The executor returns `Park(kind="conversation", path=row)`. The first turn is:
    - the initiative's first message, for round 1, first step;
    - the step's defects or the reopen reason, in later rounds;
    - otherwise the row's `prompts.open`.
  - **Her word.** It may be worded freely, in any language (FR-12). Recognising it is the agent's job, told by `prompts.close`. The agent confirms in one line, writes the step file, and writes the attestation `.orchestrator/session/close`. That file sits in the self-ignored folder beside `reply.md` and holds the id of the attempt it answers.
  - **Turn start.** The dispatcher removes any attestation left by an earlier turn.
  - **Turn end**, after the turn's commit:
    - the attestation names a different attempt → it is discarded, with a gate record;
    - it names this attempt, but a later message is still unfinished → it is discarded, with the gate record `close deferred: later message`. The next turn runs, and the agent re-attests if her word still stands;
    - otherwise the dispatcher removes it, writes the `step_close` gate record and sends `step_close` with the current `park_seq`, in that order, in one unit of work before the send.

    Without an attestation nothing closes. A step file that turned `done` is only shown.

  - **Resumed execute.** On `step_close`, the AD-17 close check runs first. Then the executor routes the step file with `rules/routing.route` and the row's contract:
    - `done` → the row is `done`, and the next rows (`git.commit`, `git.push` on `spec/{slug}`) run (FR-12);
    - anything else → the row parks `conversation` again, with the routing sentence as the reason, and the session reopens (FR-12, the step shows why; UX Q4).

First turn as a Run input (owner B8, 2026-11-22): the initiative use cases pass it as the Run input first_turn; the executor reads no initiative.

- **Amendment** *(Operator ruling, 2026-11-27, MCP initiative tools)***:** Her word may come from her agent (AD-23 amended, same date). A message posted through the MCP tool `post_session_message` carries the prefix `[the operator's agent] `; a close word in it counts as hers, and the prefix in the transcript is the record that her agent said it, as her proxy. Recognition, attestation, the turn-end checks and the step file's done word are unchanged: without the attestation and the done word nothing closes, whoever sent the word.

### AD-39 — a client package is a folder in the hub, installed per project by reference *(ratified 2026-11-22, initiative orchestrator-initiative-steps)*

- **Binds:** `domain/entities/project_package.py` (new), `use_cases/packages.py` (new), the template store, REST and MCP operations, the guide
- **Prevents:** a second copy of a persona or skill (FR-25); one package refused on a second project; a project silently picking up another project's install; two owners of the initiative folder
- **Rule:**
  - **The format.** A package is `package.yaml` plus the files it names, in the project's hub repository:

    ```yaml
    name: rebecamurillo-initiatives
    sequence:                             # workflow templates, in order (FR-10)
      - { workflow: spec,  template: templates/spec.yaml }
      - { workflow: merge, template: templates/merge.yaml }
      - { workflow: build, template: staged-initiative-hub }   # a shipped template, by name
    gate: { pass: [pass], fail: [fail], owners_key: owners }
    status_map:                           # step-file words → initiative statuses (FR-5, FR-14)
      final: done
      blocked: waiting for her
    ```

  - **The folder.** The initiative folder is not a package key. Its only source is `repository.initiative_folder`, default `initiatives` (owner answer 4). `create_run` binds the Run input `initiative_folder` from it: an omitted value is the repository's folder, a value equal to the repository's folder or under it is kept, and any other value is refused naming both. Spec and merge Runs get the repository's folder; the build Run gets `{folder}/{slug}`, so the shipped `staged-initiative-hub` is unchanged. The out-of-folder check and AD-17 read only that input.
  - **Install.** The record `project_package` holds `{project_id, path, ref, sha, installed_at}`. The repository is the project's hub, so personas resolve in the Run's worktree, the same repository. Install reads `package.yaml` at `ref` through the `Git` port, validates it and its templates with AD-15's one function, and stores each template under the qualified name `{package.name}.{template}`, tagged with `sha`.
  - **Two projects, one package.** The same package on two projects is allowed: Familio and the orchestrator project both run the hub's process. A project's new initiatives resolve its sequence through its own `sha`. A name clash is refused only between different packages.
  - **No copies.** A `conversation` row's `persona` and `skill` resolve in the Run's worktree, at the Run's branch. A change to a persona therefore applies from the next step (FR-9), and the local lead sessions read the same text (FR-25).
  - **Remove** is refused while an initiative created from the package has neither `cancelled_at` nor `pr_merged_at`. The refusal names them (FR-23).
  - **Operations:**
    - `PUT`, `GET` and `DELETE /projects/{id}/package`;
    - `PUT /projects/{id}/run-defaults` (`default_budget_usd`, `default_harness`, `default_model`, `default_autonomy`);
    - `PUT /repositories/{id}/initiative-folder`.

    Each gets an MCP tool in `ALLOWED_OPERATION_IDS` (AD-34). This is the install path without a screen (FR-26). The existing full-replace `PUT`s are untouched.
  - **The guide** gains a page that documents `package.yaml`, the `conversation` kind, the step file and its words, and the status map (FR-27). The chain procedure (`initiatives/spec`, `initiatives/chain`) moves into the hub's package. The guide keeps a pointer page saying that a package carries its own procedure. AD-32, amended: the guide's `initiatives/spec` and `initiatives/chain` may be pointer pages to the package's procedure.

### AD-40 — Every step that ran has a log, and one key joins its views *(ratified 2026-11-22, initiative orchestrator-initiative-steps)*

- **Binds:** a new `StepLog` port and its adapter, `steps/git_*.py`, `steps/pr_link.py`, `steps/plan_check.py`, `apply_step_result._close_attempt`, the retention sweep, `api/routers/run_attempts.py`, `GET /runs/{id}/graph`, the Run page islands
- **Prevents:** an empty log shown without a reason (FR-31, SM-4); a token in a log; a node, a row and a drawer that point at different attempts (FR-29); a second capture path for files read
- **Rule:**
  - **Writing.** Every deterministic executor writes through one port, `StepLog.write(run_id, seq, n, lines)`, which stores `/work/logs/{run_id}/{seq:03d}-{n}.log` and returns the path. Each line is an operation asked of the `Git` or `PullRequests` port and its answer, in words. Every line passes `redact()`, the one function the harness env already uses.
  - **The endpoint** answers one of three states, read from `log_path`, the file and `attempt.log_removed_at`:
    - the text;
    - `no output`, for an empty file;
    - today's `log no longer on disk`, for a swept file. The sweep sets `attempt.log_removed_at`.

    A skipped row says it has no attempt.
  - **The step identity** on the wire is `(run_id, seq, n)`, with the latest attempt as the default. The graph's nodes, the steps table and the drawer all carry it, and the drawer lists the attempts.
  - **The drawer's payload** is `{log, files_read, files_written}`:
    - `files_written` is the diff from `attempt.start_sha` to `attempt.end_sha`;
    - `files_read` comes from the attempt's facts on run-metrics path 2 **[experiment]**. If the facts keep no paths, the drawer reads `not recorded` for agent steps too, no capture path is added, and FR-29's path consequence goes to the product-lead as a PRD change.
  - **The order.** The before / agent / after strip comes from the plan rows of the frame. The API sends it, and `RunDiagram` renders only what it gets.
- **Amendment** *(2026-11-22, initiative orchestrator-initiative-steps, decision B6)***:** The facts kept no read path at 505f9b09, so read paths become a new fact kind on run-metrics path 2, with no new table: `EventKind` gains `read`, the Claude extractor writes one `read` event per distinct path (extractor version 2), and Codex and OpenCode declare files read not available. This replaces the fallback's "no capture path is added".

## Consistency Conventions

| Concern | Convention |
| --- | --- |
| Routes | `/api/v1/<feature>` per feature router: `projects`, `repositories`, `templates`, `runs`, `steps` (served by `routers/history.py`), `queue`, `harnesses` — bearer auth lives in `api/deps.py`, login is web-client-side (AD-4); `/healthz`, `/openapi.json` unversioned. Repository actions: `POST /repositories/{id}/clone-check`, `POST /repositories/{id}/init` (starts `repo-init@1`). Harnesses: `GET /harnesses`, `GET /harnesses/{name}/probe` (AD-10), `POST /harnesses/{name}/readiness`. Trajectories: `GET /projects/{id}/trajectories.jsonl`. Actions on a Run: `POST /runs/{id}/signals {kind, payload}` (AD-13). Worktree files: `GET /runs/{id}/files?path=`, `PUT /runs/{id}/files`. Attempt log: `GET /runs/{id}/attempts/{attempt_id}/log` with cursor paging (FR-34). Activity: `POST /runs/{id}/activity {focused_seconds}` batched every 60 s into `run.active_seconds`, `run.last_opened_at`. |
| Read models | Every screen reads one endpoint shaped for it (`GET /runs?view=board`, `GET /runs/{id}` with steps, stories strip, cost block, gate record, worktrees, compare URLs; `GET /queue`; `GET /steps`); the UI performs no joins or aggregation across endpoints. |
| Ids & keys | UUIDv7 (`uuid.uuid7()`) for every entity; `step_run.seq` orders, `step_run.path` names; engine ids only inside `engine_ref`. |
| Dates & money | ISO 8601 UTC with `Z`; DB `timestamptz`. Money `numeric(12,6)` USD, JSON as string; tokens as integers; local models cost `0` with tokens. |
| Errors | RFC 9457 `application/problem+json` `{type, title, status, detail, instance, errors?}`; validation errors list `{template?, version?, line?, path?, reason}`; 401 bad token, 409 signal invalid for the current status or clone check failed, 422 validation and plan-time errors. |
| Form errors (web-client) | Actions return `ActionError` carrying the problem body; the page re-renders with every submitted value and prints `detail` verbatim plus `errors[]` beside the field named by `path`; no toast, no redirect on error. |
| Lists | `{items: [...], next_cursor: str \| null}`; filters as query params; no envelopes elsewhere. |
| Status tokens | Run `queued running needs_you done failed cancelled`; Step `planned queued running done blocked checkpoint error skipped`; UI tokens `QUE RUN BLK CHK DON ERR CAN SKP`; `needs_you` renders `BLK` or `CHK` from `run.park_kind`, and `paused` renders `CHK`. `skipped`, `unvalidated`, `liveness` are words; only `deterministic` or `human` gates may render green. |
| Template variables | `{{name}}` / `{{name.field}}` substitution only; `inputs` are the whole scope of a template; conditions (`pause_*_when`, `escalate_when`) are a single item field or `output.status == <token>`. |
| Naming | Python `snake_case`, modules singular by concept; TypeScript `camelCase`, components `PascalCase.tsx` in `src/islands/` (interactive) and `src/components/` (Astro, static); stores in `src/stores/`; step kinds dotted lowercase. |
| Logging | `structlog` JSON to stdout; every line inside a Run carries `run_id`, `path`, `attempt`; harness stdout/stderr to `attempt.log_path`. |
| Time | `Clock` port in domain; no `datetime.now()` outside infrastructure. |
| Front-end data | Islands poll through the Astro proxy on a single `nanostores` interval store (5 s while any Run is running, else 30 s); state swap without animation; a failed fetch renders the full-surface readout with the failed request and a retry control (FR-24). |
| UI signal & voice | NFR-6/NFR-8 as written, plus: exactly one element per card or row carries a signal colour (green running, amber needs you, red failed); a screen with nothing needing the Operator has no amber or red pixel; copy names the mechanism whenever an action changes a file or branch. Visual tokens: `DESIGN.md`; surfaces: `EXPERIENCE-v1.md`. |
| Front-end auth | Cookie `orch_session`, signed with `ORCHESTRATOR_SESSION_SECRET`; middleware `src/middleware.ts` guards every page except `/login`. |
| Commits & branches | Conventional commits; orchestrator commits `story {id}: {title} (orchestrator)`, `story {id}: skipped by operator`, `wip: story {id} attempt {n} (interrupted)`, `orchestrator: prepare story {id} attempt {n}`, `spec: operator edit (orchestrator)`; repo-init branch `chore/bmad-init-{n}`, `n` the first ordinal free on the origin (AD-7); readiness branch `readiness/{harness}/{date}`. |
| Terminal resume | `docker compose exec backend-api <harness resume …>`. |
| Environments | One environment: the Mac mini compose stack. Local development is the same compose file with `.env` pointing LiteLLM and Langfuse at `localhost`. |
| Operations | Nightly `pg_dump` of the whole database (schemas `public` + `dbos` together) by a host cron to `host/backups/`, 14 days kept; `work` logs and worktrees removed by `worktree_gc`; `agent-home` is not backed up (sessions may be lost, PRD §5). Migrations run at container start (`alembic upgrade head`) before `DBOS.launch()`. |
| Code quality | Python: ruff (lint+format), mypy strict on `domain/` and `application/`, import-linter; TypeScript: eslint (+ the AD-1 restrictions) + prettier + `tsc --noEmit` + `astro check`; both in `make lint`. |

## Stack

| Name | Version |
| --- | --- |
| Python | 3.14 |
| uv | 0.12.9 |
| FastAPI | 0.141.1 |
| Pydantic / pydantic-settings | 2.13.5 / 2.15.0 |
| SQLAlchemy / psycopg / Alembic | 2.0.52 / 3.3.5 / 1.19.1 |
| dbos | 2.31.0 |
| langfuse (Python SDK) | 4.15.1 |
| structlog / PyYAML / cryptography | 26.1.0 / 6.0.3 / 50.0.1 |
| pytest / pytest-asyncio / pytest-cov / httpx / schemathesis | 9.1.1 / 1.4.0 / 7.1.0 / 0.28.1 / 4.25.2 |
| ruff / mypy / import-linter | 0.16.5 / 2.3.1 / 2.14 |
| Node.js / pnpm | 24 (LTS line, image `node:24-bookworm-slim`) / 11.25.0 |
| Astro / @astrojs/node / @astrojs/react / @astrojs/check | 7.2.10 / 11.1.5 / 6.0.5 / 0.9.10 |
| React / nanostores / @nanostores/react | 19.2.8 / 1.5.2 / 1.1.0 |
| openapi-typescript / openapi-fetch | 7.13.0 / 0.17.0 |
| @codemirror/state / view / lang-yaml | 6.7.2 / 6.43.10 / 6.1.3 |
| @dagrejs/dagre | 3.1.1 |
| Vitest / @playwright/test | 4.1.11 / 1.62.1 |
| PostgreSQL | 18 (image `postgres:18`) |
| LiteLLM (host) / Langfuse (host) | 1.99.0 / v4.27.0 |
| @langfuse/opencode-observability-plugin | 0.3.0 |
| bmad-method | 6.11.0 |
| Claude Code / Codex CLI / OpenCode | 2.1.258 / 0.152.1 / 1.18.26 |
| Docker base images | python:3.14-slim-trixie, node:24-bookworm-slim |

## Structural Seed

```mermaid
graph LR
  browser[Operator browser] -->|orch_session cookie| web[web-client<br/>Astro 7 on Node 24]
  web -->|Bearer ORCHESTRATOR_TOKEN<br/>/api/v1| api[backend-api<br/>FastAPI + DBOS walker + harnesses]
  api --> pg[(PostgreSQL 18<br/>public + dbos schemas)]
  api -->|subprocess, HARNESS_ENV_CONTRACT| h[claude · codex · opencode]
  h -->|langfuse_* and x-litellm-* headers| litellm[LiteLLM · host]
  litellm --> prov[Anthropic · OpenAI · oMLX]
  h -->|OTLP or plugin| lf[Langfuse · host]
  api -->|OTLP spans| lf
  litellm -->|langfuse_otel| lf
  api -->|https, GITHUB_TOKEN per command| gh[GitHub]
```

```mermaid
graph TB
  subgraph host [Mac mini host]
    litellm[litellm :4000]
    langfuse[langfuse :3000]
    omlx[oMLX :8000]
    backups[(host/backups nightly pg_dump)]
    subgraph compose [docker compose — non-root, cap_drop ALL, no-new-privileges]
      web[web-client :4321]
      api[backend-api :8000]
      pg[(postgres :5432)]
      work[(volume work: base, wt, logs)]
      home[(volume agent-home)]
    end
  end
  web --> api
  api --> pg
  pg --> backups
  api --- work
  api --- home
  api -->|host.docker.internal| litellm
  api -->|host.docker.internal| langfuse
  litellm --> omlx
```

```mermaid
erDiagram
  PROJECT ||--o{ REPOSITORY : has
  PROJECT ||--o{ RUN : scopes
  REPOSITORY ||--o{ RUN : targets
  TEMPLATE_VERSION ||--o{ RUN : pins
  TEMPLATE_VERSION }o--o{ TEMPLATE_VERSION : calls
  RUN ||--o{ STEP_RUN : plans
  STEP_RUN ||--o{ ATTEMPT : executes
  RUN ||--o{ GATE_RECORD : records
  RUN ||--o{ TRAJECTORY : yields
  HARNESS ||--o{ RUN : dispatches
```

Fields that carry an invariant (other fields follow the PRD glossary): `project.env_vars_enc`, `log_prompt_content` (AD-5); `repository.default_branch`, `install_command`, `quality_gate_command`, `unit_test_command` (stored, unused), `test_globs`, `clone_check{status, at, output, bmad_version}` (AD-14, AD-17); `harness{name, enabled, last_readiness_at, failing_check, version_pin}` (AD-10; an informational badge — read by no gate); `template_version.yaml`, `hash`, `calls[]`, frozen once pinned (AD-15); `run.engine_ref` (null = saved, AD-12), `plan_ref`, `after_run_ids` (uuid list, empty by default — fan-in, AD-12), `accepted_paths[]`, `worktree_path` (current), `worktrees[]{branch, path, created_branch, pushed}`, `compare_urls[]`, `trace_id`, `budget_usd` (nullable — `tracked, no cap`, AD-11), `spend_usd`, `manual_estimate_h` (immutable after start), `park_kind`, `park_path` (null on a `dependency` park), `terminal_session`, `re_review_done`, `active_seconds`, `last_opened_at` (AD-6, AD-7, AD-11, AD-13, AD-14); `step_run.seq` (dense, orders), `path` (unique per Run), `label`, `kind`, `gate`, `status`, `reason`, `with_resolved`, `retry_count`, `redispatch_count` (AD-7..AD-9); `attempt` — one per execution of any row — `n`, `started_at`, `ended_at`, `status`, `engine_ref`, `start_sha`, `end_sha`, `root_start_sha`, `root_end_sha` (the worktree root's range, written only when the row declares `workdir`; AD-17), `frozen_test_files` (first attempt of a story frame only), `log_path`, and for `agent` rows `harness`, `model`, `session_id`, `pgid`, `exit_code`, `tokens_in/out`, `cost_usd` (AD-10, AD-11, AD-14, AD-17); `gate_record.event` (AD-8); `trajectory` append-only (AD-19).

**Template DSL v1 keys** (the set `validate.py` accepts):

| Level | Key | Type | Notes |
| --- | --- | --- | --- |
| template | `name`, `version`, `description`, `inputs`, `steps`, `type` | string, int literal, string, map, list, `interactive \| auto` | `inputs.<name>: {type: project \| repository \| string \| path \| enum \| number \| item, required?, default?, values?}`; `type` defaults to `auto` |
| step | `id`, `uses` xor `run`, `with`, `gate`, `timeout_min`, `on_fail` | slug, kind / command string, map, `liveness \| deterministic \| human`, int, `escalate \| fail \| continue \| {redispatch, max}` | `gate` missing → `unvalidated`; `timeout_min`, `on_fail` rejected on `template` |
| step `uses: agent` | `with` declares exactly one dispatch form *(ratified 2026-09-15, FR-5/FR-14)*: `skill` (a string, as shipped `story.yaml`'s `with {skill, args?, prompt_extra?}` already does) **or** `prompt` / `prompt_file`; plus `prompts {dispatch, rendered, answer, halt}` — the Template's own prose, `{{ }}`-resolved at plan time with single-brace runtime tokens (`{skill}`, `{spec_folder}`, `{story_id}`, `{intent}`, `{path}`, `{condition}`, `{answer}`) filled at dispatch *(ratified 2026-09-27, Operator decision: the orchestrator sends no words a template did not write; `compose_prompt` fills and joins, never authors)* — `expect {files: [glob], success: [token], blocked: [token], checkpoint: [token], misconfigured_when: [sentence]}` — the row's declared result contract, free-form tokens, routed by `rules/routing.py` with `success=[done] blocked=[blocked] checkpoint=[ready-for-dev]` as the default for a row that declares no lists; `status_in` stays accepted, validated and unconsulted (deprecated), as does `escalate_when` *(ratified 2026-09-27, same decision)* — `retry {max, prompt, resume_session?}`, `pause_when`, `stall_min` | | zero own-text dispatch forms with `skill` present requires `prompts.dispatch` and `prompts.rendered`; more than one own-text form (`prompt` beside `prompt_file` included), or `prompts.dispatch`/`prompts.rendered` beside an own-text form, is a validation error; `pause_when` requires `prompts.halt`; a token in two routing lists is a validation error; `prompt_file` is read from the working folder; every form goes through `compose_prompt` (AD-9) and carries `expect`; each `files` glob must match exactly one file; `resume_session` defaults true and falls back to a new session when the harness lacks `resume` |
| step `uses: agent` *(ratified 2026-11-01, senior unblock)* | `consult {model, harness?, skill, on, timeout_min?, prompts {dispatch, answer}}` | string, harness, skill, list ⊆ `blocked \| protected_path`, int, map | optional; planned only when `model` resolves non-empty; `harness` defaults to the row's; `dispatch` fills `{skill} {spec_folder} {story_id} {condition} {decision}`, `answer` fills `{condition} {answer}`; rejected on other kinds (AD-22) |
| step `uses: git.submodule` *(ratified 2026-09-23, hub-Run initiative workflow)* | `with` bare or `{update: true, recursive?: bool}` (`recursive` defaults true; issue #89 A2, 2026-12-23), **xor** `{workdir, branch, base?}` | — / path + branch names | the two forms are told apart by their keys; keys of both forms together, or `workdir` without `branch`, is a validation error |
| step `uses: agent \| git.commit \| git.push` *(ratified 2026-09-23, hub-Run initiative workflow)* | `with {workdir}` | path, repository-relative | optional; the step runs in that folder's own repository (AD-9), which must be an initialized submodule at execution — the validator checks the path's shape, never its existence |
| step `uses: template` | `with {name, version, inputs}` | | callee inputs checked by name and type |
| for_each | `for_each`, `as`, `steps`, `pause_before_item_when`, `pause_after_item_when`, `parallel` | list-file path, name, list, item field, item field, rejected | one per file, no nesting |

**Shipped kinds** (`application/steps/`):

| Kind | Gate | Default `timeout_min` | Behaviour |
| --- | --- | --- | --- |
| `plan.check` | deterministic | 5 | first row of every plan; list files at the branch head vs `plan_ref` → park `plan_stale` (AD-7); Story-file statuses are deliberately not re-checked — a Story `done` since planning lands as `misconfigured: unexpected status` (accepted exposure of deferred starts) |
| `git.worktree` | deterministic | 5 | AD-14; opens the worktree and nothing else — the install is a declared template row *(ratified 2026-09-27)*; `with {mode: attach}` takes the declared branch by its exact name at its origin head (AD-7) |
| `git.sync` | deterministic | 5 | fetch + `pull --ff-only`; recorded no-op when the branch has no upstream; non-fast-forward → park `push_rejected` (`sync: branch diverged`) |
| `git.merge` | deterministic | 5 | `with {from}`; merges `origin/{from}` into the current worktree's branch with `--no-ff`; conflict → park `merge_conflict` (AD-13); already contained → `done · already merged` |
| `shell` (`run:`) | deterministic | 30 | command in the worktree with the Project env; empty → planned `skipped` |
| `agent` | liveness | — (stall detector, default 30; `timeout_min` only when declared) | protected-path check of the previous attempt → WIP commit → `project-context.md` + signal writes → prepare commit → `start_sha` → `compose_prompt` → dispatch → protected-path check → FR-16 routing → `Gateway.spend` → budget rule; `with {workdir}` runs the whole sequence in that submodule's repository while the hub anchors stay checked at the worktree root (AD-9, AD-17) |
| `git.submodule` | deterministic | 10 | AD-14; two forms, told apart by its `with` keys: bare or `{update: true}` → init + update of the Run worktree's submodules, recursive unless `recursive: false` (issue #89 A2, 2026-12-23); `{workdir, branch, base?}` → create-or-checkout `branch` inside the submodule at `workdir`, upstream set, cut from `origin/{branch}` when that submodule's remote holds it and from the submodule's current HEAD otherwise. Both go through the Git port's credential path (a submodule may be private, AD-5); the branch is taken by its exact name, never allocated (AD-7) |
| `git.commit` | deterministic | 5 | commit-guard (spec folder staged first), `frame_start_sha` protected-path check; `with {workdir}` commits in that submodule's own repository instead (AD-9) |
| `git.push` | deterministic | 5 | refuses default branch; rejected push → park `push_rejected`; `with {workdir}` pushes the submodule's branch to the submodule's own origin, and the default-branch refusal reads the submodule's default branch (AD-14); with {allow_default_branch: true} in an interactive template pushes the default branch of an attached worktree; retry {max, sync_first} syncs and pushes again, each try logged (AD-37) |
| `git.branch_delete` | deterministic | 5 | `with {branch}`; deletes `origin/{branch}` through the `RemoteBranches` port; a branch the remote does not hold → `done · already gone`; the default branch → park `misconfigured`; a rejected delete → park `push_rejected`; one log line per operation through `StepLog` (AD-37, AD-40) |
| `pr.link` | liveness | 5 | compare URL appended to `run.compare_urls[]` |
| `issue.read` *(issue workflows, 2026-12-25; pending the Operator's ratification)* | deterministic | 5 | `with {number, path, require_label?}`; one GitHub issue into the worktree file `path`: frontmatter, the body fenced under a heading naming it untrusted, the comments of `OWNER`/`MEMBER`/`COLLABORATOR` only, fenced, bounded at 200 KB; closed, a pull request, missing, without `require_label`, edited after that label was applied (GraphQL `lastEditedAt` against the last `labeled` timeline event; unreadable → park), labelled by its own non-maintainer author, or a `path` that is a link → park `misconfigured`; GitHub only (AD-5, AD-14 amended) |
| `pr.open` *(same amendment)* | deterministic | 5 | `with {branch, base?, body_file?, title?, closes?}`; opens `branch → base` or updates the open one (never a second); title from `title`, the first `# ` line of `body_file`, or the branch; `Closes #N` appended when owed; body bounded at 65 536 characters; URL in `output_ref`; GitHub refusing, or a `body_file` that is a link → park `misconfigured` |
| `pr.merge` *(same amendment)* | deterministic | — (bounded by `wait_min`) | `with {branch, base?, mode?, method?, require_checks?, required?, delete_branch?, wait_min?}`; `manual` → `done · merge left to a person`; the pull request is found by head and base and its head must be the worktree's HEAD, which the row waits for GitHub to show for at most 2 min (else `push_rejected`); waits for check runs, statuses and unfinished CI suites of that commit plus `required` and the base branch's required status checks (30 s polls; green only after a 2 min grace and 1 min without change; AD-9 amended), reading the Run's status through the `RunStatusReader` port before every poll and before the merge; merges at that sha, deletes the head; pending → `timeout`, failing or none → `verify_failed`, merge refused → `push_rejected`, five unreadable polls or a Run no longer running → `misconfigured`; merged at the worktree's HEAD → `done` |
| `checkpoint` | human | — | parks `checkpoint`; `continue` → `done`; `with {when}` resolving falsy → planned `skipped · no checkpoint` (AD-7) |
| `conversation` | human | — | `interactive` templates only; `with {skill, persona, step}`; parks `conversation` (row `checkpoint`) and its session opens by itself (AD-23 amended); a row outside a non-empty `round_steps` → `skipped · not in this round`; closes only on `step_close` (AD-38) or a forced `skip_step` |
| `template` | — | — | path segment; not a row |
| `bmad.install` | deterministic | 30 | `npx bmad-method@$BMAD_VERSION install --yes --directory <worktree>` + gitignore lines |

```text
ai-orchestrator/
  AGENTS.md                      # constitution for agents working on this repo
  Makefile                       # test · e2e-api · e2e-ui · lint · openapi · up · down
  docker-compose.yml             # web-client, backend-api, postgres; volumes work, agent-home; hardening flags
  .env.example                   # every variable of both components (AD-20)
  contracts/openapi.json         # exported by backend-api, consumed by web-client (AD-3)
  templates/                     # shipped Template YAML: repo-init.yaml, story.yaml, epic.yaml, initiative.yaml,
                                 #   initiative-hub.yaml, initiative-hub-epic.yaml, initiative-hub-story.yaml (the hub-Run path, AD-9/AD-12/AD-14)
  scripts/harness/{_common,claude,codex,opencode}.sh   # install · configure · doctor per harness; HARNESS_ENV_CONTRACT + HARNESS_ENV_ALIASES (AD-10, AD-20)
  scripts/readiness_fixture.sh   # materialises fixtures/readiness-repo/ as a git repo with _bmad/ at BMAD_VERSION (AD-10)
  fixtures/readiness-repo/       # one-story repository run through epic@1 by the harness readiness run (AD-10)
  host/                          # README.md, litellm.config.yaml, backups/ (AD-20, Operations)
  backend-api/
    AGENTS.md
    Dockerfile                   # python:3.14-slim + uv + node 24 + git/gh + claude/codex/opencode + bmad-method; non-root `agent`
    pyproject.toml               # deps, ruff, mypy, import-linter contracts
    alembic/
    src/orchestrator/
      domain/                    # entities, statuses, ports/{engine,harness,git,workspace,process,gateway,tracer,clock,repositories}.py
      application/               # use_cases/{create_run,plan_run,start_attempt,apply_step_result,signal_run,preflight,projects,templates,queue,harness_readiness,record_trajectory}.py
                                 # steps/<kind>.py, templates/{validate,plan}.py, graph.py, rules/{routing,budget,protected_paths}.py
      api/                       # routers/<feature>.py, schemas/, deps.py (bearer auth)
      infrastructure/            # dbos/, db/, git/, workspace/, process/, harness/<name>/, gateway/, tracing/, crypto/, settings.py
      main.py
    tests/unit/{fakes,domain,application,api}/
    tests/e2e/
  web-client/
    AGENTS.md
    Dockerfile                   # node:24 build → astro node standalone
    astro.config.mjs             # output: 'server', adapter node standalone, react()
    src/pages/                   # login, index (board), workflows/[id], workflows/[id]/steps/[...path] (FR-34), workflows/new, runs, projects, templates
    src/pages/api/[...path].ts   # proxy → backend-api with bearer (AD-1)
    src/middleware.ts            # cookie guard
    src/actions/                 # form posts
    src/islands/                 # Board, RunDetail, Diagram (shared SVG renderer), RunDiagram, TemplateDiagram, StepDetail (FR-34), RunsQueue, RunsHistory, TemplateEditor, ProjectForm, NewWorkflow (React)
    src/components/              # static Astro components (instrument-dark tokens)
    src/stores/                  # nanostores: polling, session, filters
    src/api/{schema.d.ts,client.ts,server.ts}
    tests/unit/  tests/e2e/
```

| Variable | Used by | Meaning |
| --- | --- | --- |
| `ORCHESTRATOR_TOKEN` | both | the one credential (AD-4) |
| `ORCHESTRATOR_SESSION_SECRET` | web-client | cookie signing key |
| `ORCHESTRATOR_SECRET_KEY` | backend-api | Fernet key for Project env vars |
| `BACKEND_API_URL` | web-client (server) | `http://backend-api:8000` |
| `DATABASE_URL` | backend-api | `postgresql+psycopg://…` (app + DBOS system DB) |
| `DBOS_APPLICATION_VERSION` | backend-api | pinned walker version (AD-6) |
| `GITHUB_TOKEN` | backend-api git, and the `GitHub` REST adapter *(issue workflows, 2026-12-25; pending the Operator's ratification)* | push/clone; issues, pull requests, checks, merge (AD-5) |
| `LITELLM_BASE_URL`, `LITELLM_API_KEY`, `LOCAL_MODELS` | harness env, gateway adapter | gateway; `LITELLM_API_KEY` can only call models (AD-5) |
| `LITELLM_SPEND_KEY` | backend-api `infrastructure/gateway/` only | reads `/spend/logs/v2` (AD-11); never in a harness env |
| `MAX_ACTIVE_RUNS` | backend-api | global queue concurrency (AD-12), default 2 |
| `LANGFUSE_BASE_URL`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`, `LANGFUSE_ENVIRONMENT` | backend-api, harness env (OpenCode plugin spells it `LANGFUSE_BASEURL`) | tracing (AD-11) |
| `BMAD_VERSION`, `CLAUDE_CODE_VERSION`, `CODEX_VERSION`, `OPENCODE_VERSION`, `LANGFUSE_OPENCODE_PLUGIN_VERSION` | image | pins (AD-16) |
| `CLAUDE_ALLOWED_TOOLS` | claude adapter | PRD §8 Q1 |
| `WORK_DIR` (`/work`), `AGENT_HOME`, `TEMPLATES_DIR` (`../templates` dev, `/app/templates` image) | backend-api | volumes |
| `LOG_PROMPT_CONTENT_DEFAULT`, `LOG_LEVEL` | backend-api | FR-2 default, logging |
| `LITELLM_OTEL_V2=true`, `LANGFUSE_*` | host LiteLLM | `langfuse_otel` callback (host/README.md) |

## Capability → Architecture Map

| Capability / Area | Lives in | Governed by |
| --- | --- | --- |
| FR-1 token login | web-client `pages/login`, `middleware.ts`; backend `api/deps.py` | AD-1, AD-4 |
| FR-2..FR-4 projects, repositories, clone check (incl. `bmad_version`), daily re-check | `use_cases/projects.py`, `infrastructure/git`, scheduled job `clone_check` | AD-5, AD-6, AD-14 |
| FR-30 repository initialisation | `POST /repositories/{id}/init` → `create_run(repo-init@1)`, `steps/bmad_install.py` | AD-16, AD-12 |
| FR-5..FR-7 templates, versions, diagram | `templates/{validate,plan}.py`, `graph.py`; island `TemplateEditor` | AD-15, AD-9 |
| FR-8 pre-flight (origin, base, branches per epic, held branches, `epics.yaml` + `stories.yaml` parse, id rule, checkpoints, SPEC.md, harness probe + model list, shared-branch warning, installed `skill:`, existing story files, clone check), What will run, save without start, manual estimate immutable, queue position, stale-plan check at start | `use_cases/preflight.py` (pure `plan_run`), `create_run`, walker first step | AD-7, AD-10, AD-12, AD-14, AD-16 |
| FR-9..FR-11 checkout, install, baseline, loop, verify, commit-guard, push, compare link | `steps/*`, shipped templates | AD-7, AD-9, AD-14, AD-17 |
| FR-12 durability, WIP commit, orphan kill, internal errors | `infrastructure/dbos/walker.py`, `apply_step_result`, `steps/agent.py`, `ProcessRunner` | AD-6, AD-7, AD-8, AD-14 |
| FR-13 branch partition, saved Runs, fan-in `after_run_ids` | `engine.enqueue` partition, `use_cases/queue.py`, dependent resolution at the terminal transition | AD-12, AD-8, AD-7, AD-14 |
| FR-13 hub-Run initiative (one Run, `repos/*` submodules as working folders, sequential epics on one branch) | `steps/git_submodule.py`, `workdir` in `steps/{agent,git_commit,git_push}.py`, the `Git` submodule operations, `templates/initiative-hub*.yaml`; no endpoint — `/workflows/new` | AD-9, AD-12, AD-14, AD-17 |
| FR-14, FR-21, FR-33 harness dispatch (`skill:` / `prompt:` forms), live probe, readiness diagnostic, resume command, terminal poll | `infrastructure/harness/<name>/`, `scripts/harness/` (`probe` verb), `use_cases/harness_readiness.py`, `GET /harnesses/{name}/probe`, `GET/POST /harnesses`, `fixtures/readiness-repo/`, job `terminal_poll` | AD-10, AD-11, AD-13, AD-16, AD-5 |
| FR-15 project context file | `steps/agent.py` via `Workspace` | AD-9, AD-14 |
| FR-16, FR-17, FR-31 contract evaluation, ambiguous-file archive, budget halt, protected paths + accept | `steps/agent.py`, `steps/git_commit.py`, `rules/{routing,budget,protected_paths}.py`, `Gateway.spend_for_attempt` | AD-8, AD-9, AD-11, AD-17 |
| FR-18..FR-20 answer and retry (reply-or-restart `mode`, resume by default), continue (incl. inline story edit), skip step/story/epic, cancel (offered while a Run runs, not only at a stop), start a saved Run | `use_cases/signal_run.py`; `POST /runs/{id}/signals`; `PUT /runs/{id}/files` | AD-13, AD-8, AD-9, AD-10, AD-14 |
| FR-22..FR-24, FR-29 board, run detail, refresh, embedded run diagram, active time | islands `Board`, `RunDetail`, `RunDiagram`; `GET /runs?view=board`, `GET /runs/{id}`, `GET /runs/{id}/graph`, `POST /runs/{id}/activity` | AD-1, AD-3, AD-15, conventions |
| FR-34 step-run detail | page `workflows/[id]/steps/[...path]`, island `StepDetail`; `GET /runs/{id}`, `GET /runs/{id}/attempts/{attempt_id}/log` | AD-1, AD-13, AD-15 |
| SPEC-senior-unblock CAP-1..3 consult and test approval | `steps/agent_consult.py`, `rules/consult.py`, `apply_step_result`, `attempt.role` | AD-9, AD-10, AD-17, AD-21, AD-22 |
| SPEC-senior-unblock CAP-4 stop identity | `run.park_seq`, `signal_run` | AD-24 |
| SPEC-senior-unblock CAP-5, CAP-8, CAP-9 provider errors, pause, rejected retro | `rules/harness_failure.py`, `signal_run`, `apply_step_result`, template `expect` | AD-9, AD-13 |
| SPEC-senior-unblock CAP-7 Operator session | `use_cases/session_turn.py`, `Engine.enqueue_session_turn`, Run page | AD-13, AD-23 |
| SPEC-senior-unblock CAP-10..12 chat | `domain/ports/chat.py`, `infrastructure/chat/`, `jobs/chat_poll.py`, Project settings | AD-5, AD-24, AD-25 |
| FR-25 queue and history | `use_cases/queue.py`, `GET /steps` | AD-6, AD-12 |
| FR-26..FR-28 gateway (two keys), trace, cost per attempt | `infrastructure/{gateway,tracing}`, `env_for(attempt)` | AD-5, AD-10, AD-11 |
| FR-32 trajectory record + export | `use_cases/record_trajectory.py`, `GET /projects/{id}/trajectories.jsonl` | AD-19 |
| NFR-3, NFR-4 isolation, egress | Dockerfile non-root, compose hardening flags, `HARNESS_ENV_CONTRACT`; egress allowlist deferred | AD-5, AD-10, AD-14 |
| NFR-6, NFR-8 UI signal and voice | web-client components, copy | conventions |
| NFR-7 build size | compose + two Dockerfiles + `host/` | AD-20 |
| GUIDELINES anchors, trajectories, TDD | AGENTS.md ×3, `rules/protected_paths.py`, `trajectory` | AD-17, AD-18, AD-19 |

## Deferred

- **Consults on `merge_conflict`, `push_rejected`, `timeout`** — add to `consult.on` when a Run shows the need.
- **A required `Signal.stop`** — optional while every client is first-party (AD-24).
- **Per-repository GitHub tokens** — the Fernet column (AD-5) is where they land.
- **LiteLLM virtual keys / per-Project budgets** — tags carry attribution.
- **OpenCode trace parenting** — no inbound traceparent exists; user/session id only. The OpenCode v2 upgrade replaces the plugin path (`experimental.openTelemetry` is removed there).
- **Egress allowlist (NFR-4)** — compose hardening flags ship; the allowlist is a host firewall rule documented in `host/README.md`, not enforced by the MVP.
- **Parallel epics inside one template** — `parallel` stays rejected by the validator; deferred across Runs.
- **Workdir-aware `pr.link`** — a hub Run appends the hub repository's compare URL only; member-repository compare URLs from a submodule `workdir` are deferred, and the Operator opens them from the member repository's own pushed branch (2026-09-23, hub-Run initiative workflow). Nothing else of that workflow is deferred: it is one ordinary Run started from `/workflows/new`.
- **Re-planning a queued Run when its list files changed** — parks `plan_stale` now (AD-7); a re-plan is a new Run.
- **Release of the global slot on park** — `MAX_ACTIVE_RUNS` is the lever (AD-12); deferred across Runs. A Run waiting on its dependencies (`after_run_ids`) is the one exception: it is saved (`engine_ref` null) and holds neither the slot nor its branch (2026-09-23).
- **Per-step DBOS child workflows** — the port (AD-6) allows the adapter to switch without touching use cases.
- **Second backend container / shared `work` volume** — allowed by the adapter and volumes.
- **SSE instead of polling** — same endpoints; the `nanostores` interval store is the only place to change.
- **Trajectory outcome rows** (merged / reverted signal of GUIDELINES §10) — needs a GitHub webhook or manual entry; the `trajectory` row already carries the SHAs to join on.
- **FR-1 lockout** — COULD; web-client middleware counter.
- **Astro Container API component tests** — experimental; unit-test islands with Vitest + React Testing Library instead.
- **Secret rotation** (`MultiFernet`) — single key now.
- **Visual template editor, multi-user, roles** — out of scope per PRD §5.

### Open at handoff

1. **Codex `TRACEPARENT`** is honoured in source, not documented. Day-1 check; fallback is the Langfuse Codex plugin with a seeded trace (flat), under AD-11's session floor.
2. **`DBOS.step_id` equals `operation_outputs.function_id`** is implied by the docs, not stated. Day-1 check; only the adapter depends on it.
3. **Claude tool allowlist** for `bmad-build-auto` under `dontAsk` (PRD §8 Q1) — `CLAUDE_ALLOWED_TOOLS`, resolved on day 3.
4. **Global skill stubs resolve the worktree as `{project-root}`** for each harness, and Codex `multi_agent` / OpenCode subagents satisfy `bmad-build-auto`'s subagent requirement — the readiness run (AD-10) decides; fallback: `git.worktree` copies the stubs into the worktree's git-ignored skill folders.
5. **Spend headers coexist with Langfuse headers.** `x-litellm-session-id` (attempt id, spend logs) and `langfuse_session_id` (run id, traces) are set together; the readiness run asserts the Langfuse session shows the Run id and `/spend/logs/v2` returns the attempt's rows. Fallback if they collide: drop `x-litellm-session-id` and sum by `request_tags @> '["attempt:<id>"]'` through `GET /global/spend/tags`.
6. **Two Gateway keys on the host LiteLLM** (PRD §8 item 5): `LITELLM_API_KEY` generated with `key_type: llm_api` (source-verified in 1.99, undocumented), `LITELLM_SPEND_KEY` = master or `proxy_admin_viewer` key so `/spend/logs/v2` returns every user's rows. Day 1, `host/README.md`; fallback: one master key for both, recorded as an accepted exposure.
7. **Harness writes outside the worktree** — resolved 2026-11-02: every harness writes the decision inside the dispatch tree, in a self-ignored `.orchestrator/` folder (AD-22).
8. **Chat APIs behind one port.** Stories 3-1, 3-2, 3-4 and 3-5 are verified against mocked transports. The Operator checks bot-token auth and host reachability with the Projects page's connection test at the 3-3 done checkpoint, and reply polling at the 4-2 done checkpoint, each with a real bot token.
9. **Login through Tailscale Serve** is untested; the Run link in a thread depends on it.
