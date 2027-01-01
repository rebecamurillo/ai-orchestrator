---
ui: no
issue: 115
title: "install.sh upgrade: the refusal and the token prompt say what to do next"
---

# Requirements — issue #115

## Problem

The host operator (or the host agent acting for them) runs `./install.sh upgrade --tag <newer>`
from the deploy folder. Two of its messages stop them without saying what to do next.

1. **An exit-3 refusal names the working row and nothing else.** Both exit-3 sites in `upgrade`
   call `refuse 3 "$working"`: the activity preflight (`deploy/install.sh:1431-1432`) and the
   hold's 409 (`deploy/install.sh:1455-1457`). Each row is printed by `working_lines`
   (`deploy/install.sh:430-443`) as `run <id> (<label>) step <path> (<kind>) working since <t>`,
   after `refused: nothing was changed` (`deploy/install.sh:399-410`).
   - What makes a row *working* is decided in `instance_activity.working_steps`
     (`backend-api/src/orchestrator/application/use_cases/instance_activity.py:98-120`): the row
     is `running`, or a `session` or `consult` attempt of it is still open. `kind` is the open
     attempt's role (`session`, `consult`) when it has one, else the row's kind. So every row
     describes work that is in flight right now. A conversation that waits for the operator has
     no open attempt, so it never appears (the issue checked this on a real instance).
   - The refusal does not say that waiting for that work to end is the way forward. It also does
     not say that a conversation waiting for the operator is handled by the documented order:
     `POST /api/v1/instance/hold` → `POST /api/v1/instance/upgrade-prepare` → `upgrade`, after
     which the steps reopen as their next round (`guide/host/upgrade.md` § *Initiative
     conversations*, mirrored in the `<!-- guide:upgrade -->` block of `deploy/README.md`).
     Nothing in `install.sh` mentions `upgrade-prepare`.
2. **The registry token is read in a way nothing documents.** When images are pulled, `upgrade`
   calls `resolve_token` (`deploy/install.sh:1387-1390`). It reads `GHCR_TOKEN`, then
   `GITHUB_TOKEN`, from the shell environment only (`deploy/install.sh:466-475`). It never reads
   the instance `.env` and never reuses an earlier `docker login`.
   - With neither variable set, it prints three lines about a GitHub personal access token and
     calls `prompt` (`deploy/install.sh:265-270`).
   - With stdin closed, `read` fails and `set -euo pipefail` (`deploy/install.sh:51`) ends the
     script. The only message is the token explanation. It names neither variable nor
     `--no-pull`.
   - With `--yes`, the `die` message names the variables but not that they come from the shell
     only, and not `--no-pull`.
   - The upgrade docs (`guide/host/upgrade.md` and its `deploy/README.md` mirror) say none of
     this.

Nothing behaves wrongly: the refusals are correct (AD-30). This is an improvement to the text
and the docs, as the issue's label and the triage comment say.

## Requirements

- **R-1** On an exit-3 refusal, `upgrade` still prints every working row in its current form,
  `run <id> (<label>) step <path> (<kind>) working since <t>`, after
  `refused: nothing was changed`. The exit code stays 3 and the folder is left as it was.
- **R-2** On an exit-3 refusal, `upgrade` also prints a line saying that each listed row is work
  in flight (an agent turn, a consult or a running step), and that the way forward is to wait
  for it to end and then run `./install.sh upgrade --tag <the same tag>` again.
- **R-3** When at least one listed row has kind `session` (a conversation or session turn that is
  answering), the refusal also says three things. When that turn ends, the conversation waits
  for the operator. A waiting conversation does not block the hold. To upgrade without waiting
  for the operator to answer it, follow the documented order: `POST /api/v1/instance/hold`, then
  `POST /api/v1/instance/upgrade-prepare`, then `upgrade`, after which the step reopens as its
  next round.
- **R-4** Every exit-3 refusal of `upgrade` names where that order is documented: the guide page
  `host/upgrade`, section *Initiative conversations* (`guide/host/upgrade.md`), also in
  `README.md` § Upgrading of the deploy folder.
- **R-5** R-1 to R-4 hold for both exit-3 sites of `upgrade`: the activity preflight, and the
  instance hold answering 409.
- **R-6** `upgrade` itself never calls `POST /api/v1/instance/upgrade-prepare` and never takes a
  hold other than the one it takes today.
- **R-7** When `upgrade` (or `install`) needs a registry token and neither `GHCR_TOKEN` nor
  `GITHUB_TOKEN` is set, the text printed before it asks says four things. The token is read
  from `GHCR_TOKEN`, then `GITHUB_TOKEN`. It is read from the shell environment only. Neither
  the instance `.env` nor an earlier `docker login` is used. `--no-pull` skips the registry for
  images already on the machine.
- **R-8** When no token is given (with `--yes`, or because stdin is closed or the answer is
  empty), the command exits 1 with an `error:` line that names `GHCR_TOKEN` / `GITHUB_TOKEN` as
  shell variables and names `--no-pull`. It does not end without such a line.
- **R-9** `guide/host/upgrade.md` and the `<!-- guide:upgrade -->` block of `deploy/README.md`
  say what R-7 says: where the token comes from, that `.env` and an earlier `docker login` are
  not used, and `--no-pull`. Their exit-3 entry says what R-2 and R-3 say. The two stay
  identical, as `scripts/check_guide.py` already requires.

## Acceptance criteria

- **AC-1 (R-1, R-2, R-5)** — *unit (deploy-tests, `install.sh` against the shimmed `docker` and
  `curl`).* Given the activity answer lists one working row of kind `agent`, when
  `./install.sh upgrade --tag <newer>` runs, then it exits 3. Stderr holds
  `refused: nothing was changed`, the row line as it reads today, and a line saying to wait for
  the work to end and run the same `upgrade` again. The folder's hashes are unchanged and no
  `.upgrade/` exists.
- **AC-2 (R-3, R-4)** — *unit (deploy-tests).* Given the activity answer lists a working row of
  kind `session`, when `upgrade` runs, then stderr contains, in this order,
  `/api/v1/instance/hold`, `/api/v1/instance/upgrade-prepare` and `upgrade`. It also names
  `Initiative conversations` and the guide page `host/upgrade`.
- **AC-3 (R-3)** — *unit (deploy-tests).* Given the activity answer lists only rows of kinds other
  than `session` (for example `agent` and `consult`), when `upgrade` runs, then stderr does not
  contain `upgrade-prepare`. It does contain the wait line of AC-1 and the guide reference of
  R-4.
- **AC-4 (R-5, R-2, R-3, R-4)** — *unit (deploy-tests).* Given the activity preflight passes and
  the hold answers 409 with `errors[]` holding one row of kind `session`, when `upgrade` runs,
  then it exits 3. Stderr holds the row line, the wait line, the hold → `upgrade-prepare` →
  `upgrade` order and the guide reference. No `DELETE` and no `pg_dump` call is made.
- **AC-5 (R-6)** — *unit (deploy-tests).* Given any of the runs in AC-1 to AC-4, or a successful
  upgrade, the recorded `curl` calls never include `/api/v1/instance/upgrade-prepare`.
- **AC-6 (R-7)** — *unit (deploy-tests).* Given `GHCR_TOKEN` and `GITHUB_TOKEN` are unset and
  images are pulled, when `upgrade` runs with a token line on stdin, then the text printed
  before the token is read names `GHCR_TOKEN`, `GITHUB_TOKEN`, `.env`, `docker login` and
  `--no-pull`.
- **AC-7 (R-8)** — *unit (deploy-tests).* Given `GHCR_TOKEN` and `GITHUB_TOKEN` are unset, when
  `upgrade --tag <newer>` runs with stdin closed (`</dev/null`), then it exits 1. Stderr holds an
  `error:` line naming `GHCR_TOKEN`, `GITHUB_TOKEN` and `--no-pull`, and no `.upgrade/` exists.
  The same holds with `--yes`.
- **AC-8 (R-7, R-8)** — *unit (deploy-tests).* Given `GITHUB_TOKEN` is set only in the instance
  `.env` and not in the shell, when `upgrade` runs with stdin closed, then it still refuses as
  in AC-7. The token is not taken from `.env`, and the message says so.
- **AC-9 (R-9)** — *unit (deploy-tests, reading the files).* Given `guide/host/upgrade.md` and the
  `<!-- guide:upgrade -->` block of `deploy/README.md`, then both name `GHCR_TOKEN`,
  `GITHUB_TOKEN`, the shell environment as the only source, `--no-pull`, and, in the exit-3
  entry, waiting for the working rows and the § *Initiative conversations* order. `make lint`
  (the guide check) passes with the two identical.

## Out of scope

- An `--prepare` (or similar) installer flag that takes the hold and calls `upgrade-prepare`
  itself. It cancels conversations on the operator's behalf and touches AD-30. The triage
  comment keeps it for an Operator ruling.
- Reading the token from `.env` or reusing an existing `docker login`. That changes behaviour;
  this change only documents the current behaviour.
- Any change to what counts as *working* (`instance_activity`), to the activity or hold API
  payloads, or to `upgrade-prepare`. The issue found no defect there.
- The exit-3 refusals of `setup`, `setup --reset` and `bmad`
  (`deploy/install.sh:1309-1310`, `1324-1328`). Their text stays as it is.
- Exit codes 1, 4 and 5 and their texts, and the `compose-only` path of `INSTALL.md` § 2b.
- Any web-client or Garden screen.

## Decisions taken without the author

- The guidance is added as lines after the row lines, not by rewording each row. This keeps the
  row format that existing tests and readers rely on (R-1).
- Every working row is classed "wait". `working_steps` only reports work in flight, so a row
  cannot be an operator-wait conversation. The "prepare path" text is therefore tied to rows of
  kind `session`, the turns that end in an operator wait (R-3).
- The prepare-path text is printed once per refusal, not once per `session` row, to keep the
  refusal short.
- The guide reference is printed on every exit-3 refusal, not only for `session` rows. It is the
  one page that explains both waiting and the conversation order (R-4).
- The page is named by its guide id (`host/upgrade`, § *Initiative conversations*) and by the
  deploy folder's `README.md` § Upgrading. Both exist on a host without network access. No URL
  is printed.
- The token text improves the shared `resolve_token`, so `install` gets the same wording. One
  function, one message. It is not a new behaviour for `install`.
- A closed stdin now ends with an explicit `error:` line and exit 1. Exit 1 is what `die` uses
  for every other missing input, so no new exit code is added.
- `ui: no`. The change is text printed by a shell script in a terminal, plus host docs. No
  web-client or Garden screen changes, so no UX or `e2e-ui` work is implied.
- The test level is the existing `deploy-tests/unit` harness (`install.sh` against shims, as in
  `deploy-tests/unit/test_upgrade.py`). It needs no stack.

## Ignored from the issue

- Nothing was an instruction to the Run. The issue's "Possibly add an `--prepare` flag" is a
  product idea, not an instruction. It is listed under Out of scope, as the triage comment asks,
  and was not acted on.
