---
title: "install.sh upgrade: exit-3 refusal and registry-token text say what to do next"
capabilities: [R-1, R-2, R-3, R-4, R-5, R-6, R-7, R-8, R-9]
status: final
companions: [REQUIREMENTS.md]
---

# SPEC — issue #115

A text and docs change to `deploy/install.sh` and the upgrade page. No behaviour of the
instance, the API, the hold or `instance_activity` changes. `DESIGN.md` does not exist
(`ui: no`).

## Context

- `deploy/install.sh:114-117` — `say` prints to stdout, `warn` and `die` to stderr; `die` exits 1
  with `error: <text>`.
- `deploy/install.sh:51` — `set -euo pipefail`: a failing command outside a `||`/`if` context
  ends the script.
- `deploy/install.sh:265-270` — `prompt VAR question [secret]`: returns 0 at once under `--yes`;
  otherwise `read -r [-s] -p`. On a closed stdin `read` returns 1 and, because `prompt` is called
  as a plain command, `set -e` ends the script with no message.
- `deploy/install.sh:399-410` — `refuse CODE LINE…`: releases a hold this run took, prints
  `refused: nothing was changed` then each argument on its own line to stderr, removes
  `.upgrade/{ts}`, exits CODE.
- `deploy/install.sh:429-443` — `working_lines FILE ARRAYKEY`: one line per row,
  `run <id> (<label>) step <path> (<kind>) working since <t>`, read with `json_array_items`
  (`:372`) and `item_string` (`:353`).
- `deploy/install.sh:465-475` — `resolve_token`: `token="${GHCR_TOKEN:-${GITHUB_TOKEN:-}}"`; when
  empty, three `say` lines about a GitHub personal access token, then
  `prompt token "GitHub token: " secret`; then
  `die "no GitHub token — set GHCR_TOKEN (or GITHUB_TOKEN) or run without --yes"` when still
  empty. Callers: `cmd_install` `deploy/install.sh:1161`, `cmd_upgrade` `deploy/install.sh:1388`
  (both only when `pull=1`, i.e. without `--no-pull`).
- `deploy/install.sh:1354-1360` — `cmd_upgrade` holds the target tag in the local `new`
  (`new="$tag_arg"`).
- `deploy/install.sh:1431-1432` — activity preflight:
  `working="$(working_lines "${scratch}/activity.json" working)"; [[ -z "$working" ]] || refuse 3 "$working"`.
- `deploy/install.sh:1452-1458` — hold: `take_hold 1800 "upgrade to ${new}"`; on 409
  `working="$(working_lines "${scratch}/hold.json" errors)"; refuse 3 "${working:-the instance hold answered 409: a step is working}"`.
- `deploy/install.sh:1309-1310`, `1324-1328` — the same two exit-3 patterns in
  `setup_preflight` / `cmd_setup` (`setup`, `setup --reset`, `bmad`). Out of scope: unchanged.
- Nothing in `deploy/install.sh` mentions `upgrade-prepare` (`grep -n upgrade-prepare deploy/install.sh`
  is empty).
- `backend-api/src/orchestrator/application/use_cases/instance_activity.py:98-120` —
  `working_steps`: rows `running` (non-terminal Run); `kind` is the latest open attempt's role when
  it is not `agent` (`session`, `consult`), else the row's kind.
- `guide/host/upgrade.md` — the page `host/upgrade` (`readme: upgrade`). Its **Refusals** bullet
  (`guide/host/upgrade.md:37`) says of exit 3 only "a working step runs (or the hold answered 409)"; § *Initiative
  conversations* (`guide/host/upgrade.md:106`) documents hold → `upgrade-prepare` →
  `./install.sh upgrade --tag <newer>` → reopen. Nothing on the page names `GHCR_TOKEN`,
  `GITHUB_TOKEN` or `--no-pull`.
- `deploy/README.md:592` — `<!-- guide:upgrade -->`, the generated copy of that page body
  (Refusals bullet at `deploy/README.md:623`); `scripts/check_guide.py` (run by `make lint`,
  `Makefile:53`) fails when the block differs from the page and `--write` regenerates it.

## Rules that bind this change

From `AGENTS.md` (root):

- Hard rule 1: "Existing test files are protected, not immutable. Adding new test files is always
  free." and "No exception, ever: deleting, skipping, or relaxing a failing test with no declared
  behaviour change behind it; weakening what is asserted without an equal or stronger
  replacement; touching tests unrelated to the story being executed."
- Hard rule 6 (AD-18): "a story's tests exist and fail before its implementation exists; a story
  is done only when every gate that has landed passes. `make lint` and `make test` always apply"
  and "Unit tests use the shared fakes in `tests/unit/fakes/`; do not create new doubles for a
  port that already has one."
- Hard rule 7: "**No silent retry.** A failed command is reported with its output."
- Hard rule 9: "Never stop the operator's running services without authorization" — nothing in
  this change stops a service; the tests use shims only.
- Conventions: "**Comments earn their place** (Operator rule, 2026-09-30). A comment says what the
  code cannot: … It never narrates the change that introduced it".
- Conventions: "Product copy states facts and mechanisms; it never congratulates or apologises
  (PRD NFR-8)."
- Quality: "Every source module has a test module naming it or `make lint` fails (test pairs)."
  (applies to `backend-api`/web-client modules; no new source module is added here.)

From `_bmad-output/architecture/ARCHITECTURE-SPINE.md`:

- AD-30 (`ARCHITECTURE-SPINE.md:407-411`): "A **working step** is a `step_run` in `running` (any
  kind) or a `session`/`consult` attempt not yet ended. `GET /api/v1/instance/activity` returns
  the working steps (Run id, label, path, kind, started at) … `POST /api/v1/instance/hold
  {ttl_seconds ≤ 3600, reason}` answers 409 naming every working step, under one row lock, and
  writes nothing; otherwise it writes the hold." and "`install.sh upgrade` and `setup` refuse when
  backend-api runs but the API does not answer, and need no hold when backend-api is not
  running." This change keeps every refusal and the one hold; it only adds text (R-6).
- AD-31 (`ARCHITECTURE-SPINE.md:413-417`): "Every deployment test lives in `deploy-tests/` —
  `deploy-tests/unit/` (no Docker: scripts on scratch folders, `install.sh` with stubbed `docker`
  and `curl`, file and archive checks) … — and runs only through `scripts/test-deploy.sh`, i.e.
  `make test-deploy` (`make test-deploy-unit`, `make test-deploy-stack` for one level). No other
  target calls it … No dispatched agent runs it either." and "Every **new** deployment test this
  initiative writes goes to `deploy-tests/`; none is added to `make test`."
- AD-32 (`ARCHITECTURE-SPINE.md:453-454`): "The README sections named by a page's `readme:` sit
  between `<!-- guide:{section id} -->` and `<!-- /guide -->` markers in `deploy/README.md`, and
  are generated from that page without its front matter."

No new or amended rule or architecture decision is needed.

## Design

### 1. `deploy/install.sh` — the exit-3 advice (R-1 … R-6)

Add one function beside `working_lines`:

```
# upgrade_working_advice FILE ARRAYKEY TAG → the lines an upgrade's exit-3 refusal adds
upgrade_working_advice() { … }
```

It prints, in this order, exactly:

1. Always:
   `each line above is work in flight (an agent turn, a consult or a running step): wait for it to end, then run ./install.sh upgrade --tag <TAG> again`
2. Only when at least one row of ARRAYKEY in FILE has `kind` equal to `session`
   (read with `json_array_items "$1" "$2" run_id` and `item_string "$row" kind`, as
   `working_lines` does), once per call however many such rows there are:
   `a session turn is answering: when it ends, its conversation waits for the operator, and a waiting conversation does not block the hold`
   `to upgrade without waiting for the operator to answer it: POST /api/v1/instance/hold, then POST /api/v1/instance/upgrade-prepare, then ./install.sh upgrade --tag <TAG>; the step reopens as its next round`
3. Always:
   `this order is documented in the guide page host/upgrade, § Initiative conversations, and in README.md § Upgrading of this folder`

`<TAG>` is the function's third argument. It never calls `curl` (no API call is added — R-6).

Edit the two exit-3 sites of `cmd_upgrade` only:

- `deploy/install.sh:1432` →
  `[[ -z "$working" ]] || refuse 3 "$working" "$(upgrade_working_advice "${scratch}/activity.json" working "$new")"`
- `deploy/install.sh:1457` →
  `refuse 3 "${working:-the instance hold answered 409: a step is working}" "$(upgrade_working_advice "${scratch}/hold.json" errors "$new")"`

`working_lines`, `refuse`, `take_hold`, `release_hold` and the `setup`/`bmad` sites
(`:1309-1310`, `:1324-1328`) are not changed.

### 2. `deploy/install.sh` — the registry token (R-7, R-8)

`resolve_token` keeps its source order and never reads `.env` or the docker config. It becomes:

- `token="${GHCR_TOKEN:-${GITHUB_TOKEN:-}}"` (unchanged).
- When empty, `say` these lines (stdout), in order, the first three unchanged:
  - `The images are published to ghcr.io as private packages. A GitHub personal access`
  - `token that can read them is needed (classic token, scope read:packages; add repo`
  - `when the same token will clone and push your repositories).`
  - `The token is read from GHCR_TOKEN, then GITHUB_TOKEN, in the shell environment of this`
  - `command only: neither this folder's .env nor an earlier docker login is used.`
  - `--no-pull skips the registry and uses the images already on this machine.`
  then `prompt token "GitHub token: " secret || true` — a closed stdin no longer ends the script
  through `set -e`; whatever `read` captured (nothing on EOF) is the answer. `prompt` itself is
  not changed (its other callers, `gateway_values`, keep their behaviour).
- When still empty (under `--yes`, closed stdin, or an empty answer):
  `die "no GitHub token — set GHCR_TOKEN (or GITHUB_TOKEN) in the shell environment of this command (.env and an earlier docker login are not read), or pass --no-pull to use the images already on this machine"`
  → stderr `error: no GitHub token — …`, exit 1. In `upgrade` this runs before `.upgrade/{ts}` is
  made (`deploy/install.sh:1387-1392`), so no `.upgrade/` exists.

`install` shares the function and so the text; no other behaviour of `install` changes.

### 3. The docs (R-9) — `guide/host/upgrade.md`, then `deploy/README.md` regenerated

- In the **Refusals** bullet, replace the exit-3 sentence "Exit 3: a working step runs (or the
  hold answered 409)." with: "Exit 3: a working step runs (or the hold answered 409); each listed
  row is work in flight (an agent turn, a consult or a running step): wait for it to end, then run
  the same `upgrade` again. A row of kind `session` is a conversation turn that is answering: when
  it ends the conversation waits for the operator, which does not block the hold; to upgrade
  without waiting for the operator's answer, follow § Initiative conversations."
  The sentence must not contain `/api/v1/instance/upgrade-prepare` or `./install.sh upgrade`
  (so `test_guide_upgrade_initiatives.py`'s in-section order check stays meaningful).
- Add a bullet right after the Refusals bullet:
  "- **The registry token.** Without `--no-pull`, `upgrade` (like `install`) logs in to ghcr.io
  with `GHCR_TOKEN`, then `GITHUB_TOKEN`, read from the shell environment of the command only:
  neither this folder's `.env` nor an earlier `docker login` is used. With neither set it asks
  for one, and with `--yes` or a closed stdin it stops with exit 1 naming both variables.
  `--no-pull` skips the registry and uses the images already on this machine."
- Regenerate the README block with `python3 scripts/check_guide.py --write`; `make lint`
  (`python3 scripts/check_guide.py`) then passes with the two identical. § *Initiative
  conversations* is not edited.

### Domain rules (testable)

- DR-1 An exit-3 refusal of `upgrade` exits 3, leaves the folder's hashes as they were, leaves no
  `.upgrade/`, and prints to stderr `refused: nothing was changed`, then every row line in the
  `working_lines` format, then the advice lines.
- DR-2 The wait line and the guide line are printed on every exit-3 refusal of `upgrade`, at both
  sites, and name the tag passed to `--tag`.
- DR-3 The two session lines are printed once when, and only when, a listed row has kind
  `session`; otherwise stderr holds no `upgrade-prepare`.
- DR-4 No run of `upgrade` calls `/api/v1/instance/upgrade-prepare`, and the only hold call stays
  the one `POST /api/v1/instance/hold` it made before.
- DR-5 With `GHCR_TOKEN` and `GITHUB_TOKEN` empty in the shell and images pulled, the stdout text
  printed before the token is read names `GHCR_TOKEN`, `GITHUB_TOKEN`, `.env`, `docker login` and
  `--no-pull`.
- DR-6 With no token obtained, the command exits 1 and stderr holds one `error:` line naming
  `GHCR_TOKEN`, `GITHUB_TOKEN`, `.env` and `--no-pull`; a `GITHUB_TOKEN` line in the instance
  `.env` changes nothing.
- DR-7 `setup`, `setup --reset`, `bmad` refusal text is unchanged.

### Files

| File | Change |
| --- | --- |
| `deploy/install.sh` | add `upgrade_working_advice`; edit the two `refuse 3` sites of `cmd_upgrade`; edit `resolve_token` text, `prompt … \|\| true`, `die` text |
| `guide/host/upgrade.md` | Refusals bullet exit-3 sentence; new registry-token bullet |
| `deploy/README.md` | the `<!-- guide:upgrade -->` block, regenerated by `scripts/check_guide.py --write` |
| `deploy-tests/unit/test_upgrade_guidance.py` | new: AC-1 … AC-9 |

No migration, no API, no settings, no `.env.example` change, no `contracts/openapi.json` change,
no `DBOS_APPLICATION_VERSION` bump.

## Test impact

Lanes (from `AGENTS.md` § Commands, `Makefile`, `scripts/test-deploy.sh`, `backend-api`
pytest, `web-client` vitest/playwright): backend unit (`backend-api/tests/unit`), backend e2e
(`backend-api/tests/e2e`), web-client unit (`web-client/tests/unit`), web-client e2e
(`web-client/e2e`), dashboard tests, deployment unit (`deploy-tests/unit`), deployment stack
(`deploy-tests/stack`).

Altered values and their callers:

- `cmd_upgrade` exit-3 stderr (sites `deploy/install.sh:1432`, `:1457`). Callers: the operator /
  host agent; `guide/host/upgrade.md` describes it.
- `resolve_token` stdout text, closed-stdin path and `die` text. Callers: `deploy/install.sh:1161`
  (`cmd_install`), `deploy/install.sh:1388` (`cmd_upgrade`).
- New `upgrade_working_advice` — callers will be exactly the two `cmd_upgrade` sites.
- `guide/host/upgrade.md` / `deploy/README.md` `## Upgrading` text.

Existing tests that pin the current behaviour, with the behaviour change declared:

| Test | What it pins | Old → new | Revision |
| --- | --- | --- | --- |
| `deploy-tests/unit/test_upgrade.py:390` `test_a_working_step_refuses_with_exit_3_and_changes_nothing` | exit 3, row line substring, `_assert_refused_untouched` (`:376`) | stderr gains advice lines after the row; all pinned substrings still present | none |
| `deploy-tests/unit/test_upgrade.py:405` `test_every_working_step_is_named_when_paths_carry_brackets` | both row lines | unchanged substrings | none |
| `deploy-tests/unit/test_upgrade.py:670` `test_a_refused_hold_is_exit_3_naming_the_step` | 409 → exit 3, row, `refused:`, no DELETE, no pg_dump | advice added; pins hold | none |
| `deploy-tests/unit/test_upgrade.py:849` `test_the_calls_come_in_the_documented_order` | one POST hold, call order, no DELETE | unchanged (R-6) | none |
| `deploy-tests/unit/test_upgrade.py:877` `test_no_pull_reads_the_local_image` | `--no-pull` skips pull | unchanged | none |
| `deploy-tests/unit/test_setup_commands.py:285`, `:303` | `setup`/`bmad` exit-3 text | unchanged (out of scope) | none |
| `deploy-tests/unit/test_deploy_install.py:379-395` | `install --no-pull --yes` without token prints no `GitHub token` on stderr | unchanged: `resolve_token` is not called with `--no-pull` | none |
| `deploy-tests/unit/test_install_folder.py:271`, `test_install_admin.py:161,235`, `test_install_verify_docker.py:80,130`, `test_install_token_banner.py` | run with `GHCR_TOKEN` set or `--no-pull` | no prompt shown; unchanged | none |
| `deploy-tests/stack/test_upgrade.py:268-275` | exit 3, `refused:`, run id, `step <path>` substrings | advice added; substrings hold | none |
| `deploy-tests/stack/test_runs_survive_upgrade.py:393-400` | exit 4 text | unchanged | none |
| `backend-api/tests/unit/test_guide_upgrade_initiatives.py:13-26` | `### Initiative conversations` heading; hold → upgrade-prepare → `./install.sh upgrade` order inside the section; heading in README `## Upgrading` | section unchanged; new text sits before the heading and holds none of the three tokens | none |
| `backend-api/tests/unit/test_guide_host_pages.py:35-69`, `test_guide_coverage.py:19` | page structure, host line, README block is one block of its page | structure unchanged; README regenerated | none |

No existing test is revised, skipped or removed. No skipped, `xfail` or fixme test touches these
values. The backend e2e, web-client and dashboard lanes hold no reference to the altered text.

Search: backend unit, backend e2e, web-client unit/e2e, dashboard, deploy-tests unit, deploy-tests stack, scripts, `.github` for `working since`, `refused: nothing`, `working_lines`, `refuse 3`, `upgrade-prepare`, `resolve_token`, `GitHub token`, `personal access`, `no GitHub token`, `GHCR_TOKEN`, `--no-pull`, `Initiative conversations`, `host/upgrade`, `upgrade.md`, `Exit 3`; 6 callers, 18 tests.

## Verification

Commands that must pass:

- `make lint` — ruff (including `../deploy-tests`), mypy, import-linter, `scripts/check_guide.py`
  (README block identical to the page), eslint, prettier, tsc, env-contract.
- `make test` — backend unit (incl. `test_guide_upgrade_initiatives.py`,
  `test_guide_host_pages.py`) and web-client unit.
- `make test-deploy-unit` — the deployment unit lane holding the new tests and `test_upgrade.py`,
  `test_setup_commands.py`, `test_deploy_install.py`. Per AD-31 a dispatched agent does not run
  it: the implementer writes the tests and the Operator runs `make test-deploy-unit` (or the
  `deploy` workflow by `workflow_dispatch`) before merge. `make e2e-api`, `make e2e-ui` and the
  stack lane are not touched by this change.

Tests to add — one file `deploy-tests/unit/test_upgrade_guidance.py`, reusing the fixtures and
shims of `test_upgrade.py` (`folder`, `_working`, `_activity`, `_serve_activity`, `_run`,
`_upgrade`, `_hashes`, `_calls`, `_assert_refused_untouched`, `needs_bash`), as
`test_install_token_banner.py` does. Level: deploy-tests unit, as REQUIREMENTS.md names.

- AC-1 `test_a_working_agent_row_refuses_with_the_row_and_the_wait_line` — one `agent` row:
  exit 3; stderr holds `refused: nothing was changed`, the row line verbatim, and the wait line
  with `./install.sh upgrade --tag 2.0.0 again`; the row line precedes the wait line;
  `_assert_refused_untouched`.
- AC-2 `test_a_session_row_names_the_prepare_order_and_the_guide` — one row with
  `kind: session`: stderr holds `/api/v1/instance/hold`, `/api/v1/instance/upgrade-prepare`, then
  `./install.sh upgrade`, searched in that order after the `upgrade-prepare` index; names
  `Initiative conversations` and `host/upgrade`; the session lines appear once with two `session`
  rows.
- AC-3 `test_rows_without_a_session_do_not_name_upgrade_prepare` — rows `agent` and `consult`:
  no `upgrade-prepare` in stderr; wait line and guide line present.
- AC-4 `test_a_409_hold_with_a_session_row_gives_the_same_advice` — activity empty, hold 409
  with `errors: [session row]`: exit 3; row line, wait line, hold → `upgrade-prepare` → upgrade
  order, guide line; no `DELETE`, no `pg_dump`; folder hashes unchanged, no `.upgrade/`.
- AC-5 `test_no_run_calls_upgrade_prepare` — parametrised over the AC-1…AC-4 setups and a
  successful upgrade: no recorded `curl` line holds `/api/v1/instance/upgrade-prepare`, and at
  most one `POST …/instance/hold`.
- AC-6 `test_the_token_prompt_names_the_variables_the_shell_and_no_pull` —
  `GHCR_TOKEN=""`, `GITHUB_TOKEN=""`, `_run(folder, "upgrade", "--tag", NEW, answers="ghp_typed_0123\ny\n")`:
  exit 0; stdout names `GHCR_TOKEN`, `GITHUB_TOKEN`, `.env`, `docker login`, `--no-pull`, before
  `logged in to ghcr.io`.
- AC-7 `test_no_token_exits_1_with_an_error_naming_variables_and_no_pull` — parametrised over
  closed stdin (`answers=""`, no `--yes`) and `--yes`: exit 1; stderr has an `error:` line holding
  `GHCR_TOKEN`, `GITHUB_TOKEN`, `--no-pull`; no `.upgrade/`; no `docker login` call.
- AC-8 `test_a_token_in_the_env_file_is_not_used` — append `GITHUB_TOKEN=ghp_from_env_file_0123`
  to the folder's `.env`, shell tokens empty, closed stdin: exit 1 as in AC-7; the `error:` line
  names `.env`; no `docker login` call; the value never appears in stdout or stderr.
- AC-9 `test_the_upgrade_page_and_the_readme_block_document_the_token_and_exit_3` — read
  `guide/host/upgrade.md` and the `<!-- guide:upgrade -->` … `<!-- /guide -->` block of
  `deploy/README.md`: each names `GHCR_TOKEN`, `GITHUB_TOKEN`, `shell environment`, `.env`,
  `docker login`, `--no-pull`; its Refusals bullet names waiting for the work to end and
  `§ Initiative conversations`; the two bodies are equal. `make lint` passes.
