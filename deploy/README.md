# ai-orchestrator — install and run

This directory is the client package: everything a machine needs to run a released
ai-orchestrator without the source repository. One script installs it, runs it in Docker,
and opens it on `http://127.0.0.1:4321`.

The stack is three containers — the web UI, the API, and PostgreSQL — pulling the images a
release publishes to GitHub Container Registry
(`ghcr.io/rebecamurillo/ai-orchestrator/{backend-api,web-client}`, `linux/amd64` and
`linux/arm64`). The images are private: a GitHub token that can read them is the one
thing you have to bring.

If you are developing the orchestrator itself, this is not your file: use the repository
root's `README.md`. If you are deploying the operator's own host from a checkout, that
procedure is `DEPLOY.md`.

## What you need

- **Docker** with Compose v2 — Docker Desktop (macOS, Windows with WSL 2) or Docker Engine
  plus the compose plugin (Linux). Docker Engine 26 or later: the setup service mounts volume
  subpaths (`./install.sh doctor` has a `docker engine` line). 8 GB of RAM.
- **A GitHub personal access token** (classic) with:
  - `read:packages` — pulls the two images. Your GitHub user must have been granted read
    access to the packages, or be a member of the organisation that owns them; ask the
    person who sent you this package if a pull answers `denied`.
  - `repo` — if the same token will be the credential the orchestrator uses to clone and
    push the repositories you register (the usual setup; see `GITHUB_TOKEN` below). Every
    repository you register must be reachable by this one token.
  - `workflow`, with `repo` (*Workflows: read and write* on a fine-grained token) — without
    it, GitHub refuses the push of a story that adds or changes a file under
    `.github/workflows/`.
- `curl` and `openssl` (both ship with macOS and every mainstream Linux).

## Which file is whose

Every path of this folder has one role. `product-files.json` lists the product and seed paths
with their hashes; every path it does not name is yours.

| Path | Role | What it is |
| --- | --- | --- |
| `README.md`, `VERSION`, `install.sh`, `docker-compose.yml`, `release.env`, `.env.example`, `.gitignore` | product | replaced by `upgrade` |
| `product-files.json` | product | the manifest: every product and seed path with its `sha256` |
| `kit/` | product | the bootstrap template, its installer and the MCP templates the instance serves |
| `bmad/install.sh`, `bmad/README.md` | product | the BMAD script and its notes |
| `setup/README.md`, `setup/examples/copy-folder.sh` | product | the setup notes and an example script |
| `templates/README.md`, `templates/shipped/*.yaml` | product | the template format and the shipped examples (nothing there loads) |
| `package/` | product | the default initiative package, a reference copy: copy it into your hub repository (`package/README.md`); nothing here loads |
| `compose.override.yml` | seed | written only when absent, then yours |
| `setup/bmad.choice` | seed | `installed` or `removed`; written only when absent, changed by `bmad remove` and `bmad install` |
| `setup/*.sh` | client | your scripts, run by `setup` |
| `templates/*.yaml` | client | your workflow files |
| `.env` | client | the configuration; `install` writes it when it is absent, nothing else touches it |
| `backups/`, `logs/`, `diagnostics/`, `.upgrade/` | written | created by `install.sh` and git-ignored |
| anything else you add (an LLM platform folder included) | client | never read, written or removed by the product |

Product files are replaced by `upgrade`, seed files are written only when absent, and a
client file is never read or written by the product — `.env` is the one exception, written
once by `install`.

## Install

<!-- guide:install -->

Local agent on the host or the user only.

These files come out of the image you are about to run, so they can never describe a
different version than it. Log Docker in first (`docker login ghcr.io -u <your-github-user>`,
the token as the password), then:

```bash
docker run --rm ghcr.io/rebecamurillo/ai-orchestrator/backend-api:1.0.0-beta.17 kit bootstrap | tar x
cd ai-orchestrator
./install.sh
```

`kit bootstrap` writes this whole directory — `install.sh`, the compose file, `release.env`,
the `.env` contract, this README, `product-files.json`, `kit/`, `setup/`, `bmad/`,
`templates/shipped/`, and a `VERSION` naming the tag — to stdout as a tar stream. The
starter LLM platform is not part of it (§ Getting an LLM platform). Upgrading is one
command from this folder, `./install.sh upgrade --tag <newer>` (§ Upgrading).

Offline, or where procurement needs a file to sign for: ask the person who sent you here for
`make bundle`'s tarball (`ai-orchestrator-deploy-<tag>.tar.gz`), extract it, and run
`./install.sh` from inside. `docker save` / `docker load` moves the two images the same way.

A compose-only platform (Dokploy, Coolify, Portainer) runs no script: `docker-compose.yml`
starts with a `.env` holding the secrets of `.env.example`'s REQUIRED section, each with the
command that generates it above it; `DATABASE_URL` may be left out (the compose file builds it
from `POSTGRES_PASSWORD`), and `release.env` is optional. The setup step and the upgrade
checks are then done by hand: § 2b of the repository's `INSTALL.md`.

The script asks for the token and, optionally, the gateway and tracing values, and does the
rest: it logs Docker in to the registry, writes `.env` with generated secrets, pulls the
images the compose file pins, starts the stack, proves the API answers and the token works,
runs setup under the instance hold (§ Setup scripts and BMAD), and prints:

```
  Web UI     http://127.0.0.1:4321
  API        http://127.0.0.1:8000   (Authorization: Bearer <token>)
  Login      ORCHESTRATOR_TOKEN in /path/to/ai-orchestrator/.env
             show it: ./install.sh token --show
```

The banner never prints the token, so a captured log does not hold it. The token is the one
credential — the web login and the API bearer — and it lives in `.env` beside the script;
`./install.sh token --show` prints it, and nothing else in the installer does. Log in with it.
Then follow the operator flow: create a Project,
register a Repository, run its clone check, run `repo-init` if the target repository is new
to BMAD, then start a Run from `/workflows/new` with a budget.

A setup that fails is reported with its record and `install` still exits 0: the instance is
up, and `./install.sh setup` runs it again.

Unattended, from a shell or a provisioning script:

```bash
GHCR_TOKEN=ghp_… ./install.sh --yes                    # no gateway, no tracing
LITELLM_BASE_URL=… LITELLM_API_KEY=… LITELLM_SPEND_KEY=… \
LANGFUSE_BASE_URL=… LANGFUSE_PUBLIC_KEY=… LANGFUSE_SECRET_KEY=… \
GHCR_TOKEN=ghp_… ./install.sh --yes                    # gateway and tracing given
GHCR_TOKEN=ghp_… ./install.sh --yes --no-bmad          # without the BMAD skills
```

### The gateway and tracing values

Six values, all optional, each from the environment or asked for (the secrets are read
without echo): `LITELLM_BASE_URL`, `LITELLM_API_KEY`, `LITELLM_SPEND_KEY`,
`LANGFUSE_BASE_URL`, `LANGFUSE_PUBLIC_KEY`, `LANGFUSE_SECRET_KEY`. Blank keeps the gateway,
or tracing, off. They are written only when `.env` is created, and `--yes` asks for
nothing. To add them later, set them in `.env` and run `./install.sh start`.

### Installing into a folder that already holds a configuration

`./install.sh` creates only what is missing and changes no byte of a file that is present:
an existing `.env`, `compose.override.yml` or `setup/bmad.choice` stays as it is, so
re-running it after a failure picks up where it stopped without rotating the token you
already use. Delete a file deliberately to start over. `--no-bmad` writes `removed` to
`setup/bmad.choice` when that file is absent.

### What the script wrote

`.env` (mode 600) is the release contract `.env.example` with the **REQUIRED** section
filled in: a generated `ORCHESTRATOR_TOKEN`, session secret, Fernet key and database
password, and `GITHUB_TOKEN` set to the token you gave (override by exporting a different
`GITHUB_TOKEN` before running). Everything under **OPTIONAL** keeps its default; the file
explains each line. There is no `IMAGE_TAG` line: the compose file carries the image tag, the
release pins live in `release.env`, and a line in `.env` overrides one of them.

The registry credential goes to `docker login` only. It is held by the Docker daemon's own
config, never by a container: the one credential a *process* in this stack holds is
`ORCHESTRATOR_TOKEN`.

### For the host agent

Two prompts, and that is deliberate. The first is a GitHub token: a classic PAT. `read:packages`
pulls the two private images; add `repo` if the same token will be the credential the
orchestrator uses to clone and push the repositories registered in it — the usual case, and
there are no per-repository credentials. Add `workflow` with it (*Workflows: read and write*
on a fine-grained token): without it, GitHub refuses the push of a story that adds or changes
a file under `.github/workflows/`. `docker login ghcr.io` must already have happened for
the bootstrap that produced these files; the script does its own login for the pulls. The second
is the gateway and tracing values, all optional. Blank keeps the gateway, or tracing, off: each
agent then authenticates on its own, cost figures are provisional, trace links are absent, and
the `local` harness does not exist. The starter platform is in the repository, not the folder
(README.md § Getting an LLM platform); the user runs it.

Everything else is generated or defaulted. Of the ~50 variables, the ones a client has an
opinion about are few — walk these and leave the rest alone:

| Variable | Why they would change it |
| --- | --- |
| `WEB_CLIENT_PORT`, `BACKEND_API_PORT` | 4321 or 8000 already taken on their machine |
| `BIND_ADDRESS` | `0.0.0.0` exposes the UI and API to the network. One bearer token is the entire authentication and nothing rate-limits it — read the README's *Exposure* section to them before they do this |
| `MAX_ACTIVE_RUNS` | how many Runs the engine holds at once; a parked Run keeps its slot |
| `MAX_INTERACTIVE_RUNS` | how many interactive (conversation) Runs the engine holds at once, apart from MAX_ACTIVE_RUNS |
| `READINESS_MODELS` | the default model per harness; every model named must exist in the gateway |
| `READINESS_BUDGET_USD` | the budget the readiness diagnostic gives itself |
| `WORKTREE_RETENTION_DAYS` | how long a finished Run's worktrees and logs survive |
| `HUMAN_WAIT_SECONDS` | how long a parked Run waits for them, 30 days by default |

Never echo a generated secret back to them: the script prints none, and the login token
appears only for `./install.sh token --show`, which the operator runs. `./install.sh env` re-renders `.env` without touching the stack; it will not
overwrite an existing file, so starting over means deleting it deliberately.

After the install, the first-run flow is `projects` and `runs/first-run`: create a Project,
register a Repository, run its clone check, `repo-init` if the repository is new to BMAD.

<!-- /guide -->

## Day 2

<!-- guide:day-2 -->

Local agent on the host or the user only.

```bash
./install.sh status              # docker compose ps, for this stack
./install.sh logs                # follow the orchestrator's output
./install.sh doctor              # read-only health checks; non-zero on any `fail`
./install.sh diagnose            # a redacted report to attach to a bug report
./install.sh token --show        # print the login token (ORCHESTRATOR_TOKEN); without --show, only where it is stored
./install.sh harness claude --subscription   # Claude Max/Pro login instead of an API key
./install.sh stop                # stop, keeping every volume
./install.sh start               # start again
./install.sh start --with-docker     # add a Docker daemon for Runs' commands (§ Docker for Runs)
./install.sh setup               # run setup/*.sh and BMAD now
./install.sh setup --reset       # empty the harness asset folders first (logins kept)
./install.sh bmad remove         # delete BMAD's skills and keep them out
./install.sh bmad install        # put BMAD's skills back
./install.sh upgrade --tag <newer>   # § Upgrading
./install.sh uninstall           # stop and DELETE the volumes, after typing `delete`
```

`doctor` changes nothing. It prints one `ok` / `warn` / `fail` line per check — docker and the
daemon, `docker engine` (26 or later), `.env` and its mode, `release pins` (each pin `.env`
overrides), `IMAGE_TAG` (a leftover line in `.env`, which nothing reads now), the version the
instance reports, the two ports, `/healthz` and the token, each harness's readiness,
`setup` (the last run's record and its failures), `bmad` (the installed version against the
release pin, or removed by choice), free disk, the retention and cron
settings — and every `fail` and `warn` line ends with the command to run or the variable to
set. No secret is printed, so its output is safe to paste.

`diagnose` writes `diagnostics/<timestamp>.md`: versions, `compose ps`, the last 200 lines of
the logs, and `.env` with every value masked except ports, crons, versions, directories and
flags. That file is what a bug report attaches. Read it before you send it — a log line
carries whatever a target repository printed.

`harness claude --subscription` sets `CLAUDE_SUBSCRIPTION_AUTH`, prints the two lines to
uncomment in your gateway's `litellm.config.yaml`, runs `claude login` inside the container,
and reads `GET /api/v1/harnesses` back after the restart. `--api-key` goes the other way. The
starter's README (§ Getting an LLM platform) has the whole picture, including what a
subscription does to the cost figures on screen and which half of that path has never been
run live.

`uninstall` keeps `.env`, so the token survives a reinstall; remove it yourself when you
mean it.

### If something is wrong

Start with `./install.sh doctor`. It is the whole checklist, it is useful even when the
instance does not answer at all, and the line that fails names its own fix. If that is not
enough, `./install.sh diagnose` collects everything a maintainer will ask for, already
redacted.

The bootstrap in `kit/`, installed into this directory with `kit/install.sh --project .`,
connects Claude Code, Codex or OpenCode to the instance and sends the host agent to the `host/*`
pages: install, upgrade, backup, rollback, harness and subscription setup, secret rotation,
garbage collection and filing the bug report — running these commands and reading their output
rather than improvising around them.

Ports: everything publishes on `127.0.0.1` — 4321 (web) and 8000 (API). If one is already
taken on your machine the script stops before starting anything and names the variable
that moves this stack off it (`WEB_CLIENT_PORT`, `BACKEND_API_PORT` in `.env`). It never
stops what is listening there.

### For the host agent

`./install.sh doctor` is your first move, every time, before diagnosing anything by hand. Besides
the checks listed above it covers: whether both images are actually pulled; `.env` with no
`change-me` left in a REQUIRED variable; whether `~/.docker/config.json` has a ghcr.io entry at
all (only a pull proves the credential still works); `/api/v1/version` against `VERSION`, with
the pinned BMAD and harness CLI versions; each harness's `enabled` and `failing_check`; and
Docker for Runs (`dind`).

How to read it:

- **`fail` on `.env`** — nothing else is meaningful yet. Fix it first and re-run.
- **`fail` on `token`** — the containers are running an older `ORCHESTRATOR_TOKEN` than the
  file says. `./install.sh start` re-reads `.env`.
- **`fail` on `setup`** — a setup script failed or no record exists: `./install.sh setup`
  runs it again; `logs/setup/` holds each script's output. **`fail` on `bmad`** — the
  installed version differs from the release pin: `./install.sh setup`. **`fail` on
  `docker engine`** — upgrade Docker Engine to 26 or later. **`warn` on `release pins`** —
  `.env` overrides a pin of `release.env`; delete the line to follow the release.
  **`warn` on `IMAGE_TAG`** — delete the line from `.env`.
- **`warn` on `version`** — the instance was never restarted after a refresh, or these files came
  from a different release than the instance runs. The line names the `upgrade --tag` that
  reconciles them. Decide which number is the intended one before running it.
- **`warn` on a harness** — the `failing_check` is the first failing readiness line
  verbatim. `cli not at pinned version` means the CLI in the container is not the
  `*_VERSION` `.env` pins — `backend-api` was not recreated since the pin changed, or the
  start-up install of that pin failed (`./install.sh logs` names both versions);
  `./install.sh harness <name> --version <pin>` applies it (see `host/harness-setup`);
  `not logged in (claude auth status)` means the subscription login expired (see
  `host/harness-setup`). Re-run the diagnostic with
  `POST /api/v1/harnesses/{name}/readiness`, or from the web UI's Fleet page.
- **The gateway is blank** — `LITELLM_BASE_URL` blank is the gateway's off switch. Set the
  six values in `.env` (README.md § The gateway and tracing values), then
  `./install.sh start`.
- **`dind`** — Docker for Runs. `ok … off` is the default: a repository whose commands run
  `docker compose` fails those rows with `Cannot connect to the Docker daemon`.
  `./install.sh start --with-docker` turns it on — a privileged sidecar, so put README.md
  § Trust to the user first; it is their decision. `fail` while on names the case (not
  running, unhealthy, left in an old network namespace after backend-api restarted), and
  `./install.sh start` repairs each.

<!-- /guide -->

## Setup scripts and BMAD

<!-- guide:setup-and-bmad -->

Local agent on the host or the user only.

`setup/` is yours. `install`, `upgrade` and `setup` run, under the instance hold, in this order.

1. `install.sh` makes `logs/setup` mode 1777 and runs `scripts/setup/prepare.sh` in a one-shot
   `agent` container of the backend-api image. It creates every harness asset folder and
   `.orchestrator` under the agent home, and needs no running backend-api. A failure is a
   warning: setup continues.
2. The one-shot setup container runs five phases: BMAD (when `setup/bmad.choice` reads
   `installed`); each executable `setup/*.sh` directly under `setup/` in name order; the operator
   skills of the image; the fourth phase only counts each harness's skills, for the record
   (`catalog.log` and the record's `catalog` counts); and the record itself.
3. After the setup service, when backend-api is running and the command is not `upgrade`,
   `install.sh` runs each harness script's `catalog` verb inside backend-api
   (`docker compose exec`), so the catalog changes with no restart. A failure is a warning:
   pre-flight reads the previous catalog until the next start. With backend-api stopped, its
   next start writes the catalogs; an `upgrade` recreates backend-api as its own step, and that
   start rewrites them.

A script sees the harness asset folders under `HOME` and nothing else — no secret, no login, no
database; `setup/README.md` has what it gets, the clash rule and `examples/copy-folder.sh`. The
record is `.orchestrator/setup-run.json` in the agent home; the logs are `logs/setup/{timestamp}/`.
No command restarts backend-api.

- `./install.sh setup` runs it now. Exit 0: every phase passed; 2: a script failed or the
  record is not ok; 3: refused, a step is working; 1: failed.
- `./install.sh setup --reset` first empties the harness asset folders and BMAD's record,
  then runs every phase. The harness logins are not in them and are kept.
- `./install.sh bmad remove` writes `removed` to `setup/bmad.choice` and runs setup: BMAD's
  skills are deleted and stay out through every later install and upgrade.
- `./install.sh bmad install` writes `installed` and runs setup; it is also how to restore
  BMAD after a remove.
- `./install.sh install --no-bmad` writes `removed` before the first setup.

### For the host agent

`setup/*.sh` are the client's scripts; setup runs at `install` and `upgrade` and on demand, under
the instance hold. A skill that a script changes under a `bmad-` name is restored and the script
reported failed: tell the user, do not edit around it.

<!-- /guide -->

## Editing the workflow templates

<!-- guide:template-folder -->

Local agent on the host or the user only.

The shipped templates are a starting point, not a fixed part of the product. Seven single
files ship — `staged-initiative-hub` and `staged-initiative-repo` (three agent sessions per
story: plan, implement, review, each on its own model), `issue-bugfix` and
`issue-improvement` (one GitHub issue to a merged pull request, guide page `workflows/issues`),
`repo-init`, `agent-smoke` and the off-menu `harness-readiness` — and none calls another
template. The default initiative package
is the folder `package/` beside `docker-compose.yml`: its spec, merge and build templates are
a reference copy for your hub repository, installed per project from there, never from this
folder (guide page `initiatives/package`). The format, with three
working examples, is in `templates/README.md`.

Your own templates live in the folder `./templates` next to `docker-compose.yml`, mounted
read-only into the backend at `/app/operator-templates` (`OPERATOR_TEMPLATES_DIR`). The
folder is read at start-up and on `POST /api/v1/templates/reload`; the answer lists what was
`stored`, `unchanged`, `refused` and `not_in_folder`. Editing at `/templates` in the web UI
still works: open a template and a version, edit the YAML, **Validate**, and **Save as
v{n+1}**. A saved version never changes.

When the folder holds a file named after a template, edit the file: a version saved on the instance is superseded by the file's content as the next version at the next reload or start-up, and stays listed.

A save or a reload applies to Runs planned after it: a Run that is already planned, queued or
running keeps the tree it was planned from.

An upgrade that ships a changed template adds a new version of it on first boot and never
overwrites or removes the versions you saved. A changed shipped file lands as a new version,
and a folder file of that name then wins again at the next reload or start-up.


Upgrading from 1.0.0-beta.3: the staged pieces `staged-hub-epic`, `staged-hub-story`,
`staged-epic` and `staged-story` are no longer shipped or called — `staged-initiative-hub` and
`staged-initiative-repo` are single files. A version you saved of one of those pieces stays
listed but no Run reaches it any more; re-apply its change inside the single file, as a folder
file or a web save. A folder from before this release has no `product-files.json` and is
migrated (§ Migrating an existing folder), which brings the `./templates` mount and its `.env`
values with the new `docker-compose.yml` and `.env.example`.

What you can change — step kinds, inputs, loops, checkpoints, a model or a timeout per step,
the prompts agents are sent — and the same edit loop over the API are in
the guide page `workflows/customize`, which a project's coding agent reads through the
instance (`read_guide`), so it can propose and validate a template change for
you; it saves only on your go-ahead.

A template does not decide which shell commands an agent may run. That is
`CLAUDE_ALLOWED_TOOLS` in `.env`. The shipped value allows `Bash` whole — the container is
the sandbox, and `git push` stays denied by the harness adapter — so an agent is never
parked on a denied package manager or test runner. An install that narrows it to command
families (`Bash(yarn *)`, `Bash(npx *)`, …) must list every tool its repositories use, and
a change needs `./install.sh start`.

<!-- /guide -->

## Getting an LLM platform

The product neither ships nor manages an LLM platform: this folder holds none, and no
command of `install.sh` starts one. A model gateway (LiteLLM: routes every model call, mints
per-harness keys, records spend so a Run's budget is real) and tracing (Langfuse) are
optional. Without them each coding agent authenticates on its own, cost figures are
provisional, trace links are absent, and the `local` harness is unavailable.

A starter is published: `deploy/llm-platform/` of
`https://github.com/rebecamurillo/ai-orchestrator`, at the tag `v<VERSION>` of this release
(`VERSION` in this folder). Its README there says how to start it; you run it, as its own
compose project, wherever you keep it — it is yours, not part of this folder's product. Any
other LiteLLM or Langfuse works the same way.

Point the instance at it with the six values (§ The gateway and tracing values), at install
or later in `.env` followed by `./install.sh start`. `LITELLM_API_KEY` is a model-routes-only
virtual key; `LITELLM_SPEND_KEY` is admin-scoped, reads spend, is read by backend-api only and
never reaches a harness.

Every model named in `READINESS_MODELS` must exist in the gateway's `model_list`, or
backend-api refuses to start.

## Docker for Runs (optional, off by default)

On a running instance: `$ORCHESTRATOR_BASE_URL/guide/host/docker-for-runs.md`.

## Agents in your projects

<!-- guide:agents -->

The orchestrator runs BMAD dev-loop workflows against git repositories: a Run plans every
step up front, dispatches stories to a coding-agent harness (claude, codex, opencode),
verifies with the target repository's own commands, and stops only at declared checkpoints
or when an agent is blocked. You talk to it over HTTP; humans watch the same Runs in its
web UI.

### What you need

- the instance address, `ORCHESTRATOR_BASE_URL` — default `http://127.0.0.1:8000`;
- optionally the web address, where humans watch Runs (the installer's `--web-url`);
- the token, `ORCHESTRATOR_TOKEN` — the single bearer credential — in an environment variable.

`api` is the endpoint reference — read it when you need exact
request fields. `spec-folder` is the format of the files epic and
initiative Runs read from the target repository (`epics.yaml`, `stories.yaml`,
`SPEC.md`) — **read it before authoring or reviewing those files: there are two
initiative flavors and each reads different `epics.yaml` fields.**
`workflows/customize` is how to customize a workflow template — read it before
editing or authoring one. `workflows/issues` is how to take one GitHub issue to a merged
pull request with `issue-bugfix` or `issue-improvement`. `projects` is what every Project and
Repository field does and what to confirm with the user before saving one.
`runs/first-run` is the demo: one trivial story that
proves the whole pipeline on a freshly wired project — run it before the first real Run.

### Installing the bootstrap

Run this from inside the project repository, with the two values exported:

```bash
curl -fsSL -H "Authorization: Bearer $ORCHESTRATOR_TOKEN" \
  "$ORCHESTRATOR_BASE_URL/api/v1/kit/install.sh" | bash -s -- --harness <h> --base-url "$ORCHESTRATOR_BASE_URL"
```

The bootstrap comes out of the instance that answered. Flags:

- `--harness claude|codex|opencode|all` — which agent CLI to set up (default `all`);
- `--base-url URL` — the instance address (overrides `ORCHESTRATOR_BASE_URL`);
- `--web-url URL` — the web address;
- `--token-var NAME` — the environment variable that holds the token, when it is not
  `ORCHESTRATOR_TOKEN`;
- `--project DIR` or `--home` — install into a project (default the current directory) or into
  the user's home;
- `--token` is refused: the installer writes no token, and it leaves `.env` alone.

It writes `.claude/skills/orchestrator/SKILL.md` and/or `.agents/skills/orchestrator/SKILL.md`,
the MCP configuration for each harness, and `.orchestrator/bootstrap.json`, then probes
`/api/v1/version`. From a checkout or the deploy folder, `kit/install.sh` uses the files beside it
and downloads nothing.

### Where the token lives

Export `ORCHESTRATOR_TOKEN` in the shell, or set it in the harness's environment. A project `.env`
is not read by the harness. The configuration the installer writes names the variable, never its value.

### The MCP configuration per harness

- claude: `.mcp.json` in the project, or `$HOME/.claude.json` with `--home`;
- codex: `${CODEX_HOME:-$HOME/.codex}/config.toml`, table `[mcp_servers.orchestrator]` with
  `bearer_token_env_var`; per user;
- opencode: `opencode.json`; when the project has `opencode.jsonc`, no `opencode.json` is written
  and the installer prints the block to add to it by hand.

An existing `orchestrator` entry is left as it is. What each harness supports is the page
`harness-support`.

### The host agent

The instance's host agent installs its own skill from the deploy folder with
`kit/install.sh --project .` (`host/day-2`).

### Moving from the beta.4 kit

A project set up with the beta.4 kit stops at its first upgrade, because that kit's skills hold the old
version stop. Reinstall once with this installer: it removes those skills, `.orchestrator/bin/` and
`kit.json`. After that no upgrade needs a reinstall.

### The one-token risk

There is one token. Every tool added over MCP widens what that one token can do. This is accepted
for the owner's own projects; scoped tokens are a later initiative.

### Talking to the API

Every call: `Authorization: Bearer $ORCHESTRATOR_TOKEN`. The handshake below is what proves
the pair; `GET /api/v1/ping` proves the token alone and is the fallback for an instance
older than `/api/v1/version`.

`GET /healthz` needs no token (liveness only). Errors are RFC 9457
`application/problem+json`: `{type, title, status, detail, errors[]}` — read `detail` and
`errors[]` before retrying anything. Lists are `{items, next_cursor}`. Ids are UUIDs;
money is a decimal string in USD.

The web UI lives on the same host (default port 4321). The deep link for one Run is
`/workflows/{run_id}` — hand it to the user whenever you name a Run.

The instance side of connecting a project is `./install.sh doctor` green first (`host/day-2`); the
Project, Repository, clone check and `repo-init` are `projects`.

### Handshake

Do this before anything else, every session: call the `version` tool, or `GET /api/v1/version` →
`{app_version, bootstrap_contract, guide{index, page_url, resource}, kit_version, bmad_version, bmad_installed, harness_versions{}}`, first, then read `/llms.txt`. A 404
means an instance older than the route: fall back to `GET /api/v1/ping`, say so, and treat the version
as unknown. `kit_version` is always `null`.

When the release a project was set up for differs from the instance's `app_version`, tell the user
exactly that and continue the work — a difference is reported, never a stop.

`bmad_version` is the BMAD release installed in the instance's harnesses (AD-16). The
orchestrator does not compare it with any repository: preflight has no method-version line.
A BMAD skill renders from the target's own `_bmad/`, so a repository whose manifest names
another version, or none, may render a different workflow than the one you authored for.

For the instance's host agent, a release difference is often the problem it was called about: report
it as the finding and reconcile it with `./install.sh upgrade` (`host/upgrade`). `./install.sh doctor`
needs no handshake and is the first move when the API does not answer (`host/day-2`).

### Reading the guide

The guide is open: `/llms.txt` is the index, and `/guide/{id}.md` is one page. Over MCP, the tool
`read_guide` reads it on every harness: with no id it returns the index, with a page id it returns
that page. A harness that supports resources also lists each page as `guide://{id}`, and each
procedure page is a prompt named by its id with `/` replaced by `.` (`runs/launch` is `runs.launch`).

### Contract differences

Compare the `version` answer's `bootstrap_contract` with the number the installed bootstrap states.
When the answer's number is above it, tell the user, naming the code `refusal-bootstrap-contract`
and the page `errors/refusal-bootstrap-contract`, and continue: the installed bootstrap keeps
working, and re-running the installer moves it to the newer contract when convenient. A release
difference is never a stop.

<!-- /guide -->

## Notifications

On a running instance: `$ORCHESTRATOR_BASE_URL/guide/host/notifications.md`.

## Exposure

Every published port binds `BIND_ADDRESS`, default `127.0.0.1` — the stack is reachable
only from its own machine. Setting `BIND_ADDRESS=0.0.0.0` in `.env` publishes the web UI
and the API on every interface. Before doing that, know what it means: one bearer token is
the entire authentication, the API dispatches coding agents with write access to your
repositories, and nothing rate-limits login attempts. On any network you do not fully
trust, keep loopback and put a reverse proxy with TLS (or an SSH tunnel / VPN) in front.
A proxy that terminates TLS must pass the browser's `Host` header through unchanged and set
`X-Forwarded-Proto: https` toward the web client, or the login form is refused with 403
`Cross-site POST form submissions are forbidden`. Traefik (Dokploy, Coolify) and Caddy do
both by default; with nginx, add `proxy_set_header Host $host;` and
`proxy_set_header X-Forwarded-Proto $scheme;`. No `.env` value is involved.
PostgreSQL publishes no port in any case; reach it with
`docker compose exec postgres psql -U orchestrator orchestrator` from this directory.

## Trust

On a running instance: `$ORCHESTRATOR_BASE_URL/guide/trust.md`.

## Upgrading

<!-- guide:upgrade -->

Local agent on the host or the user only.

```bash
./install.sh upgrade --tag <newer>
```

On a compose-only platform, where no `install.sh` runs, a new image tag skips every check
below; the same checks by hand are § 2b step 9 of the repository's `INSTALL.md`.

Run it from this folder, with nothing extracted over it first: `upgrade` takes the release's
files from the target image itself, and a `kit bootstrap | tar x` over this folder would
replace product files outside the hold, with no copy in `previous/`.

`upgrade` prints `running <version> → target <tag>` and refuses a target equal to what is
running. The order is fixed: it extracts the target release's folder from its own image into
`.upgrade/{ts}/staged/`; checks, with nothing written, that no working step runs and, when the
release changes `DBOS_APPLICATION_VERSION`, that no Run is in the engine; asks to continue;
takes the instance hold; takes a `pg_dump` into `backups/`; replaces each product file, the
previous copy moving to `.upgrade/{ts}/previous/`; writes each seed file that is absent; runs
setup; restarts and proves the API. It prints what it will do before it asks, and a report at
the end: `replaced`, `added`, `removed` and `edited` lines, `seed written`, the release pins
it changes, the `.env` overrides of `release.env` (which keep their value) and the Runs that
continue. An example workflow of `templates/shipped/` whose content changed, and whose name
you hold in `templates/`, is listed as `improved:`; a new one as `new:`. Your own files are
never touched.

- `.upgrade/{ts}/staged/` is the release's folder as extracted; `.upgrade/{ts}/previous/`
  holds every product file the upgrade replaced or removed. A product file whose content you
  had edited is listed as `edited` and its copy is in `previous/`.
- **Refusals** print `refused: nothing was changed` and leave the folder as it was. Exit 3:
  a working step runs (or the hold answered 409); each listed row is work in flight (an agent
  turn, a consult or a running step): wait for it to end, then run the same `upgrade` again. A
  row of kind `session` is a conversation turn that is answering: when it ends the conversation
  waits for the operator, and a waiting conversation does not block this upgrade, so run the
  same `upgrade` again. § Initiative conversations is for a release that changes
  `DBOS_APPLICATION_VERSION`; its `upgrade-prepare` cancels every initiative conversation that
  waits for the operator, and each reopens as its next round at the next start. Exit 4: the
  release changes `DBOS_APPLICATION_VERSION` and Runs are in the engine — finish or cancel
  them. Exit 5: the
  folder has no `product-files.json` — follow § Migrating an existing folder. Exit 1: anything
  else failed (the line says what). Exit 0: upgraded.
- **The registry token.** Without `--no-pull`, `upgrade` (like `install`) logs in to ghcr.io
  with `GHCR_TOKEN`, then `GITHUB_TOKEN`, read from the shell environment of the command only:
  neither this folder's `.env` nor an earlier `docker login` is used. With neither set it asks
  for one, and with `--yes` or a closed stdin it stops with exit 1 naming both variables.
  `--no-pull` skips the registry and uses the images already on this machine.
- **Rollback** is `./install.sh upgrade --tag <older>`, plus restoring the `pg_dump` of
  `backups/` when the newer release migrated the schema: migrations run forward only, so
  running an older release on a migrated database is expected to fail closed. By hand the
  backup is
  `docker compose exec postgres pg_dump -U orchestrator -Fc orchestrator > backup.dump`.
- **`DBOS_APPLICATION_VERSION`** is a release pin in `release.env` and versions the engine's
  durable step sequence. A release that changes it makes every in-flight Run unrecoverable
  under the old value, so `upgrade` refuses with exit 4 while any Run is parked, queued or
  blocked in the engine (a parked `needs_you` Run holds its slot for up to
  `HUMAN_WAIT_SECONDS`, 30 days by default). Never set it in `.env` as routine.
- **Harness CLI versions are release pins** (`CLAUDE_CODE_VERSION`, `CODEX_VERSION`,
  `OPENCODE_VERSION`, `LANGFUSE_OPENCODE_PLUGIN_VERSION`, with `BMAD_VERSION`) in
  `release.env`, read before `.env`: a line in `.env` overrides one, and `doctor` and `upgrade`
  report each override. The upgrade no longer writes pins into `.env`. At every start
  `backend-api` copies the image's CLI onto the `harness-bin` volume (`/opt/harness-cli`) when
  the image's is at the pin, and otherwise runs one `npm install` of the pin there, kept
  across a recreate.
- `./install.sh harness <claude|codex|opencode> --version X` edits `.env` and recreates
  `backend-api`. `docker compose restart` does not apply a pin: it keeps the old environment.
- The registry is needed at start only when a pin differs from the image's. A pin that
  cannot be installed refuses that harness alone (`cli not at pinned version`); the API
  still starts. The logs name the harness and both versions. Nothing retries until the next
  start.
- `harness-bin` is not backed up, and `./install.sh uninstall` removes it. To re-seed it
  from the image, stop the stack and `docker volume rm <project>_harness-bin`; both take
  the instance down, so ask the Operator first.
- `POSTGRES_DB` is fixed after first boot, and the stack supports exactly one
  `backend-api` replica.
- **Two settings an upgrade from a release before 2026-10-12 keeps as they were.** A
  Repository's `test_globs` is now exactly what you list, and an empty list freezes no test
  file; rows saved earlier still hold the former three globs (`tests/**`, `**/*.test.*`,
  `**/*.spec.*`) until you clear them in the Repository form, and every story that edits an
  existing test parks `protected_path` until then. And `CLAUDE_ALLOWED_TOOLS` in your `.env`
  still lists command families where the new default is `Bash` whole — replace the families
  with `Bash` unless you want the narrower list.
- **`VERIFY_DOCKER` is absent from an `.env` written before Docker for Runs**, which means
  off. If you added a `docker` sidecar to `docker-compose.yml` by hand, set
  `VERIFY_DOCKER=true` before the upgrade (`./install.sh start --with-docker` appends it):
  otherwise the first start after it removes that container. A volume named `docker-data`
  is reused as the image cache. A hand-added service the new file no longer declares is left
  as an orphan container — `docker compose up -d --remove-orphans` from this directory
  removes it — and `docker volume rm` removes any volume only it used.

### For the host agent

A refusal prints `refused: nothing was changed`. Report the line, do not work around it. Two
decisions are the user's:

1. **Runs in the engine on a `DBOS_APPLICATION_VERSION` change (exit 4).** They would become
   unrecoverable under the new value. A parked Run cannot be waited out: it holds its slot
   for `HUMAN_WAIT_SECONDS` (30 days). The two honest options are to answer or cancel every
   parked Run, or not to upgrade yet. `DEPLOY.md` §5.1 is the full statement; put the choice
   to the user, do not make it.
2. **Rollback.** `./install.sh upgrade --tag <older>`, plus restoring the `backups/` dump when
   the newer release migrated the schema: migrations run forward only, and an older release on
   a migrated database is expected to fail closed.

A project with the bootstrap needs nothing after an upgrade: it holds no release. When the
upgrade raises `bootstrap_contract`, its agent says so and keeps working; re-running the
installer moves it to the newer contract (`connect`). A project
still on the beta.4 kit is moved over once by reinstalling with the bootstrap installer
(`connect`). Then
`./install.sh doctor`, and check the templates — `host/runbooks`, *Template refresh*.

### Initiative conversations

An initiative's spec conversation stays parked until the operator answers, often for days, so
an upgrade does not wait for it to drain. The order that keeps every conversation:

1. `POST /api/v1/instance/hold` with `{ttl_seconds, reason}` (`ttl_seconds` 1–3600). It
   answers 409, naming them in `errors[]`, while any step is working: wait for them, then ask
   again.
2. `POST /api/v1/instance/upgrade-prepare`. It cancels each conversation that waits for the
   operator with the reason `upgrade` and lists them. It answers 409 when no hold stands, or when
   an initiative's interactive Run is queued, running or stopped on something other than a
   conversation (a merge conflict, a protected path, a blocked agent): answer or cancel that Run
   first.
3. `./install.sh upgrade --tag <newer>`.
4. At start the new release reopens each listed step as its next round. The earlier turns stay on
   the initiative page.

<!-- /guide -->

## Migrating an existing folder

A folder installed before this release has no `product-files.json`, so `upgrade` refuses it
with exit 5. Production's migration is done by hand, in this order:

1. Extract this release into a **new, empty folder** (`kit bootstrap | tar x`, § Install).
2. Copy into it from the old folder: `.env`, `templates/*.yaml` and `backups/`.
3. In the new `.env`, delete the `IMAGE_TAG` line and the six release pins —
   `BMAD_VERSION`, `DBOS_APPLICATION_VERSION`, `CLAUDE_CODE_VERSION`, `CODEX_VERSION`,
   `OPENCODE_VERSION`, `LANGFUSE_OPENCODE_PLUGIN_VERSION` — so `release.env` supplies them.
4. Check that `COMPOSE_PROJECT_NAME` in the new `.env` equals the old folder's project. When
   the old `.env` has none, set it to the old folder's name. The data volumes are named after
   the compose project: a different name starts an empty database.
5. Stop the old stack, from the old folder (`./install.sh stop`).
6. Start from the new folder (`./install.sh`; with the `.env` present it creates only what is
   missing).

An `llm-platform/` folder in the old folder stays where it is, untouched, with its stack
running — it is your environment, and the new `.env` keeps the values that point at it.
Never run an older `install.sh upgrade` across this release.

## Known limits of this package

- No push channel to agents or the UI: they poll the API (the UI every 5 s while a Run is
  active, 30 s idle). The webhook above is the one outbound notification.
- The backend image is large (~1.2 GB compressed): it carries Python, Node, three
  harness CLIs, Chromium system libraries for in-worktree browser tests, and the docker
  CLI with its compose and buildx plugins.
- The manual path still works: `cp .env.example .env`, fill in the REQUIRED section (each
  secret has its generation command above it), `docker compose pull && docker compose up -d
  --wait`; `release.env` is read with `.env` when present and is not needed, and
  `DATABASE_URL` is built from `POSTGRES_PASSWORD` when `.env` leaves it out. The contract file
  is the reference; `install.sh` is that procedure with the secrets generated for you. Without
  `install.sh` (a compose-only platform) the setup step and the upgrade checks are by hand:
  `INSTALL.md` § 2b in the repository.
