---
title: Runbooks
kind: page
audience: host
---

Local agent on the host or the user only.

# Runbooks

Rollback, backup and restore, secret rotation, models and defaults, spend reporting, garbage
collection, the harness tool allowlist, a harness CLI upgrade, template refresh and a fetch by hand are each a short runbook in
the sections below. Read the one the question is about; they carry the commands and the
consequences.

Customizing a workflow template to the project — adding a step, a checkpoint, a model per
step — is not an instance operation: `workflows/customize`.

## Runbooks — the actions that are not install, doctor, upgrade or a bug report

Read the one you need. Every command runs from the directory `install.sh` sits in. Hard rule 9
holds throughout: nothing here stops a host, container or stack the user did not ask to stop,
and the two steps that do (`compose down`, `docker volume rm`) are marked and need their
explicit go-ahead first.

### Rollback

`DEPLOY.md` §6 as commands. Which case applies is a question about the *release*, not about the
machine, and the release notes answer it.

**The release added no migration, or only backward-compatible ones** — a tag change:

```bash
./install.sh upgrade --tag <older>
```

The pre-flight prints `running <newer> → target <older>`, so the downgrade is visible before the
confirm. It takes a `pg_dump` first, which is what you want, and the product files it replaces
are kept in `.upgrade/{ts}/previous/`. The release pins come from the older release's
`release.env`; a pin `.env` overrides keeps its value and is reported.

**The release migrated the schema in a way the old code cannot read** — there is no rollback,
only a restore, and everything written since the dump is lost. Say that in those words, get
the go-ahead, then:

```bash
docker compose down                             # ask first: this stops their instance
docker volume rm <compose-project>_pgdata       # irreversible
docker compose up -d --no-build --wait postgres
docker compose exec -T postgres pg_restore -U orchestrator -d orchestrator --clean --if-exists \
  < backups/<dump>
./install.sh upgrade --tag <older>
```

Alembic refusing to start with `Can't locate revision identified by …` is the **safe** failure,
not a bug: the version table holds a revision the older image's script directory does not
contain. Report it as a blocked rollback, which is what it is.

### Backup and restore

```bash
# backup: the database, plus the .env that holds the key its encrypted columns need
docker compose exec -T postgres pg_dump -U orchestrator -Fc orchestrator \
  > "backups/db-$(date -u +%Y%m%dT%H%M%SZ).dump"
cp .env "backups/env-$(date -u +%Y%m%dT%H%M%SZ).bak"
chmod 600 backups/env-*.bak

# restore into a running database
docker compose exec -T postgres pg_restore -U orchestrator -d orchestrator --clean --if-exists \
  < backups/<dump>
```

Three things to tell them:

- `ORCHESTRATOR_SECRET_KEY` is the Fernet key for Project env vars. A database restored without
  the `.env` that encrypted it has unreadable Project env vars. Back up both or neither — and
  the `.env` copy is a secret, mode 600, never committed.
- The `work` volume (base clones, worktrees, logs) is not in the dump and does not need to be:
  a Run whose output matters is already pushed, and `worktree_gc` sweeps the rest on schedule.
- A restore that has never been performed is not a backup. Rehearsing it once, on a scratch
  compose project, is cheap.

`./install.sh upgrade` already takes a dump into `backups/` before it pulls; that is the one a
rollback restores from.

### Secret rotation

One variable at a time, in `.env`, then `./install.sh start` (which re-reads it), then
`./install.sh doctor`. Never print a rotated value into a chat, a commit, a log or a report.

| Rotating | Also do |
| --- | --- |
| `ORCHESTRATOR_TOKEN` | Re-run `kit/install.sh` in every plugged project, or edit `ORCHESTRATOR_TOKEN` in each project's `.env` by hand — every agent and dashboard holds the old one. It is also the web login. |
| `GITHUB_TOKEN` | Nothing else; the next clone or push uses it. A Run parked on `push_rejected` can be retried after. |
| `ORCHESTRATOR_SESSION_SECRET` | Every browser session is invalidated — they log in again with the same token. |
| `LITELLM_API_KEY` / `LITELLM_SPEND_KEY` | Mint them on your gateway first (its own admin UI or API), then write both in `.env` and `./install.sh start`. The spend key is backend-only and must never reach a harness. |
| `LANGFUSE_PUBLIC_KEY` / `LANGFUSE_SECRET_KEY` | Take the pair from the Langfuse project; traces written before the rotation stay where they are. |
| `POSTGRES_PASSWORD` | Change it in the database too, and keep `DATABASE_URL` in step — the two spellings must agree or the stack will not bind. |
| `ORCHESTRATOR_SECRET_KEY` | **Stop.** This is the Fernet key for every Project env var already stored; rotating it makes them unreadable. It is a re-entry of every Project's env vars, not a rotation. Say so before they touch it. |

### Models and defaults

Two files, and both matter:

- **Your gateway's `litellm.config.yaml`** — `model_list` is which models exist at all. A model
  named anywhere else and absent here answers 404 at dispatch time. Restart the gateway after
  an edit, the way its owner runs it; this folder does not start it.
- **`.env`** — `READINESS_MODELS` is the default model per harness
  (`claude=…,codex=…,local=…`), and **every model it names must exist in `model_list` or
  backend-api refuses to start.** `LOCAL_MODELS` is the alias list the `local` harness is
  offered.

A Run's own `harness` and `model` are per-Run inputs and override the defaults, so a change
here does not touch a Run that named a model. `GET /api/v1/harnesses` shows each harness's
`models` as the instance currently offers them; an empty list means that harness takes a
free-text model name.

### Spend

Report only what the API returns.

- `GET /api/v1/runs/{id}` — `budget_usd`, `spend_usd`, `gate_spend_usd`. `spend_usd` is
  what the Run cost. `gate_spend_usd` is the figure the budget check compares with
  `budget_usd`; it can be higher, and it is the one that tells how close a budget stop is.
- `GET /api/v1/runs/{id}/detail` — `cost` carries `spent_usd`, `budget_usd`, `tokens_in`,
  `tokens_out`, `wall_clock_seconds`, `active_seconds`, `provisional`, `trace_url`.
- `GET /api/v1/runs?project_id=…` — the same summaries for a project.
- `GET /api/v1/runs/{id}/steps/{step_path}` — per-attempt costs, when the question is *which
  step* spent it.

Sum what you are given. Do not model a price, extrapolate a month, or compare against a
provider's bill. `provisional: true` means the gateway was off or has not reported yet and the
figure is an estimate — say so whenever you quote it. With a Claude subscription every figure
is notional, computed from LiteLLM's price table rather than from anything billed.

### Garbage collection

The `work` volume grows without bound: base clones, a worktree per Run, logs.

- `WORKTREE_RETENTION_DAYS` and `WORKTREE_GC_CRON` in `.env` are the sweep — a terminal Run's
  worktrees and logs are kept that long, then `worktree_gc` removes them on that schedule.
  Lowering the retention is the first lever and needs only `./install.sh start`.
- Superseded image tags are the other half and are **not** swept. `docker image rm` on an old
  `ghcr.io/rebecamurillo/ai-orchestrator/*` tag is the fix — **ask first, every time**: the
  image you remove is the rollback that is no longer available.
- `./install.sh doctor` reports free space on the docker data root and warns above 90 %.
- Never `docker compose down -v`. That deletes the database.

### Harness tool allowlist

The claude harness runs with `--permission-mode dontAsk` and the list in `CLAUDE_ALLOWED_TOOLS`
(instance `.env`): a shell command outside it is denied outright, and the agent parks
`blocked` saying so. The symptom is every story parking at the same command — typically the
target repository's package manager or test runner.

The shipped default allows `Bash` whole — the container is the sandbox, and `git push` stays
denied by the adapter — so a fresh install never parks on a denied shell command. An
instance that narrowed the list (installs before 2026-10-09 shipped a list of command
families: `Bash(yarn *)`, `Bash(npx *)`, …) must cover the toolchain of every repository it
builds, or go back to `Bash`. Edit the quoted value in `.env`, then `./install.sh start`. It
is read at start-up, so the restart is required — say what is running and let the user choose
the moment. A template cannot widen this list, and answering the park does not either.

### Upgrade a harness CLI

**Pin the latest release.** When you set up or edit `.env` or `.env.example`, pin the latest
release of each of these, unless the user names a version. Look each one up, then write the
exact number, never the word `latest`, which the container refuses:

```bash
npm view @anthropic-ai/claude-code version                 # CLAUDE_CODE_VERSION
npm view @openai/codex version                             # CODEX_VERSION
npm view opencode-ai version                               # OPENCODE_VERSION
npm view @langfuse/opencode-observability-plugin version   # LANGFUSE_OPENCODE_PLUGIN_VERSION
```

`BMAD_VERSION` is outside this rule: it must equal the manifest in every target repository
(AD-16), so it moves only when those repositories do. An upgrade takes the pins from the
release's `release.env`, which can be older than the latest, so check them again after an upgrade.

A newer release can change a flag the adapters pass. After raising a pin, re-run readiness for
that harness. If it fails, tell the user which version failed and how, and do not fall back silently
to an older one: the choice of version is theirs.

The `*_VERSION` pins (`release.env`, overridden by a line in `.env`: `CLAUDE_CODE_VERSION`, `CODEX_VERSION`, `OPENCODE_VERSION`) are
what the container runs. At every start `backend-api` checks each CLI against its pin, in
order: the image's own copy at the pin is copied onto the `harness-bin` volume
(`/opt/harness-cli`), which also undoes any change made to the volume's copy; else the
volume's copy at the pin is kept; else one `npm install -g` of the pin runs, bounded to ten
minutes with no fetch retries, and replaces the volume's copy only once it reports the pin.
Only that last case touches the network.

```bash
./install.sh harness claude --version 2.1.260   # or codex / opencode
```

1. It rewrites the pin in `.env`, keeping the line's trailing comment.
2. It recreates `backend-api` (`docker compose up -d`; `restart` keeps the old environment
   and never applies a pin). That is an interruption, so say what is running and let the
   user choose the moment (`--yes` answers the confirmation). With the stack down it writes
   the pin only, and `./install.sh start` applies it.
3. It prints that harness's `[harness:<name>]` log lines from this start; a `refused` line
   fails the command. Then it prints the harness row, which reads `disabled` until readiness is re-run, because a
   pin change resets it. Re-run it from the web UI's Fleet page, or
   `POST /api/v1/harnesses/{name}/readiness`. If the recreate does not come back healthy,
   the pin is still written; `./install.sh logs` says why.

The start-up install needs the npm registry only when a pin differs from the image's. A pin it cannot
install — a typo, a version that does not exist, no network — refuses that harness alone:
its probe reports `cli not at pinned version`, and the API and the other harnesses keep
working. `./install.sh logs` names the harness and both versions. Nothing retries until the
next start: put back a version that installs and recreate.

`./install.sh upgrade --tag X` does not write pins into `.env`: it replaces `release.env` with the
release's and, before its confirmation, lists each pin that changes as `NAME old → new` and each
pin `.env` overrides (which keeps its value). Delete an override from `.env` to follow the
release. `./install.sh harness <name> --version X` is the command that edits `.env`.

`harness-bin` is not backed up; `./install.sh uninstall` removes it. To re-seed it from the
image: stop the stack, then `docker volume rm <project>_harness-bin`. Both take the
instance down — say so and get the go-ahead first.

Read the CLI's release notes before raising a pin; the harness scripts' flags were verified
against the version `.env.example` ships.

### Template refresh

Shipped templates are seeded at boot (`seed_shipped`): every shipped file is validated and
inserted only when its content hash is new. So a release that changed a template takes effect
on the next start, with no command of its own, and a file that fails validation stops start-up
outright with the file named rather than serving a half-seeded store. A booted instance
therefore has a consistent store.

The release's examples are in `templates/shipped/` (a product folder, nothing there loads).
`upgrade` lists each one whose content changed and whose name you hold in `templates/` as
`improved:`, and each new one as `new:`; compare it with your copy and re-apply what you want.

The symptom of a stale store is a Run planning steps that do not match the template shipped with
the running image — a step that should not be there, or an input the UI does not offer. Check
the instance, not the file on disk: `GET /api/v1/templates`, then
`GET /api/v1/templates/{name}/{version}`, and compare the version number against what the new
release ships. If they disagree, the instance is not running the image you think it is —
`./install.sh doctor`'s version line is where that shows up.

An upgrade also stores each changed shipped template as a new version above any the user
saved, so their customization is no longer the latest. After an upgrade, list the versions of
every template they edited and, where a shipped one landed on top, re-apply the edit as the
next version. Editing itself — the format, the validate-and-save loop, what a save reaches —
is `workflows/customize`.

### Fetch by hand

A Run does not need one. The orchestrator fetches every branch of the origin into the base
clone (`/work/<project>/<repository>/base`) before each `run:` and agent row, so a `retry`
after a fix on the remote reads the fix, and `git.merge` fast-forwards a branch that is only
behind its origin before merging. A branch that has diverged from its origin is not moved:
the `git.merge` row's log says so in a line starting `diverged:`.

To inspect a base clone by hand, run git inside the container with the instance's token from
its own environment. `askpass.sh` in the backend package is not a command to call: it is not
executable in the image, and the backend copies it into a private file of its own at start.

```bash
docker compose exec backend-api bash
git -C /work/<project>/<repository>/base \
  -c credential.helper='!f() { echo username=x-access-token; echo "password=$GITHUB_TOKEN"; }; f' \
  fetch origin '+refs/heads/*:refs/remotes/origin/*'
```

The single quotes keep the token's value off the command line; the helper reads it from the
environment. A fetch writes the same refs a running Run of that repository reads, so do it
while none is running.
