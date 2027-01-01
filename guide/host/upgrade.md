---
title: Upgrading
kind: procedure
audience: host
readme: upgrade
---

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
