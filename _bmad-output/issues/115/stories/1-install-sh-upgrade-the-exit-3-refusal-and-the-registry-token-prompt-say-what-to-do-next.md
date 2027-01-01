---
status: done
review_tier: M
followup_review_recommended: false
baseline_revision: c6ad0998e65de8ab7b7c74a6c4862e3d513b56ca
size: M
story: 1
date: 2027-01-01
context:
  - AGENTS.md
  - _bmad-output/issues/115/SPEC.md
  - _bmad-output/issues/115/REQUIREMENTS.md
  - deploy/install.sh
  - deploy-tests/unit/test_upgrade.py
  - deploy-tests/unit/test_install_token_banner.py
  - guide/host/upgrade.md
  - deploy/README.md
  - scripts/check_guide.py
  - backend-api/tests/unit/test_guide_upgrade_initiatives.py
---
# install.sh upgrade: the exit-3 refusal and the registry-token prompt say what to do next

<intent-contract>
## Intent
**Title:** install.sh upgrade: the exit-3 refusal and the registry-token prompt say what to do next

**Description (verbatim):** Done when `./install.sh upgrade` on an exit-3 refusal, at the activity preflight and at a 409
hold, still exits 3 with the folder untouched and prints `refused: nothing was changed` and
every row line as today, then a line to wait for the work in flight and run the same
`upgrade --tag` again, the hold → `upgrade-prepare` → `upgrade` order once when a row has kind
`session` and never otherwise, and the guide reference `host/upgrade` § Initiative
conversations / README.md § Upgrading (AC-1, AC-2, AC-3, AC-4); no run of `upgrade` calls
`/api/v1/instance/upgrade-prepare` or takes another hold (AC-5); with no `GHCR_TOKEN` /
`GITHUB_TOKEN` in the shell, the text before the token is read names both variables, that
`.env` and an earlier `docker login` are not used, and `--no-pull` (AC-6), and with `--yes`,
a closed stdin or a token only in `.env` the command exits 1 with an `error:` line naming
both variables, `.env` and `--no-pull`, leaving no `.upgrade/` (AC-7, AC-8);
`guide/host/upgrade.md` and the generated `<!-- guide:upgrade -->` block of `deploy/README.md`
document the token source, `--no-pull` and the exit-3 way forward, identical, with `make lint`
green (AC-9). The tests live in the new `deploy-tests/unit/test_upgrade_guidance.py`; no
existing test is revised.

Done observably: an operator who hits exit 3 on `upgrade` reads, after the unchanged row lines,
that the rows are work in flight to wait for, the exact `./install.sh upgrade --tag <tag>` to
rerun, the hold → `upgrade-prepare` → `upgrade` order only when a `session` row is listed, and
where that order is documented. An operator without a registry token in the shell learns the
two variables, that `.env` and an earlier `docker login` are not used, and `--no-pull`, and an
unattended run stops with an `error:` line and exit 1 instead of dying silently. No API call,
hold, exit code or `setup`/`bmad` text changes. The upgrade page and its README block say the
same.

## Acceptance criteria
- AC1: Given the activity answer lists one `agent` working row, When `./install.sh upgrade --tag 2.0.0 --yes` runs, Then it exits 3, stderr holds `refused: nothing was changed`, the row line `run <id> (<label>) step <path> (agent) working since <t>` verbatim, then (after it) the wait line ending `./install.sh upgrade --tag 2.0.0 again`, and the guide line naming `host/upgrade`, `Initiative conversations` and `README.md § Upgrading`; the folder hashes are unchanged and no `.upgrade/` exists.
- AC2: Given the activity answer lists one (or two) rows of kind `session`, When `upgrade` runs, Then stderr holds `/api/v1/instance/hold`, then `/api/v1/instance/upgrade-prepare`, then `./install.sh upgrade --tag 2.0.0` in that order, the session lines appear exactly once, and the guide line is present.
- AC3: Given the activity answer lists rows of kinds `agent` and `consult` only, When `upgrade` runs, Then stderr holds no `upgrade-prepare`, and holds the wait line and the guide line.
- AC4: Given an empty activity `working` and a hold answering 409 with `errors: [<session row>]`, When `upgrade` runs, Then it exits 3, stderr holds the row line, the wait line, the hold → `upgrade-prepare` → upgrade order and the guide line; no `curl DELETE` and no `pg_dump` call is recorded; folder hashes unchanged, no `.upgrade/`.
- AC5: Given any of the AC1–AC4 setups or a successful upgrade, When `upgrade` runs, Then no recorded `curl` call holds `/api/v1/instance/upgrade-prepare` and at most one `curl POST …/api/v1/instance/hold` is recorded.
- AC6: Given `GHCR_TOKEN=""` and `GITHUB_TOKEN=""` in the shell and images pulled, When `upgrade --tag 2.0.0` runs without `--yes` with stdin `ghp_typed_0123\ny\n`, Then it exits 0 and stdout names `GHCR_TOKEN`, `GITHUB_TOKEN`, `.env`, `docker login` and `--no-pull`, all before `logged in to ghcr.io`.
- AC7: Given both shell tokens empty, When `upgrade --tag 2.0.0` runs with a closed stdin (no `--yes`), or with `--yes`, Then it exits 1, stderr has an `error:` line naming `GHCR_TOKEN`, `GITHUB_TOKEN`, `.env` and `--no-pull`, no `.upgrade/` exists, and no `docker login` call is recorded.
- AC8: Given `GITHUB_TOKEN=ghp_from_env_file_0123` only in the folder's `.env` and both shell tokens empty, When `upgrade` runs with a closed stdin, Then it exits 1 as in AC7, the `error:` line names `.env`, no `docker login` is recorded, and `ghp_from_env_file_0123` appears in neither stdout nor stderr.
- AC9: Given `guide/host/upgrade.md` and the `<!-- guide:upgrade -->` … `<!-- /guide -->` block of `deploy/README.md`, When they are read, Then each names `GHCR_TOKEN`, `GITHUB_TOKEN`, `shell environment`, `.env`, `docker login`, `--no-pull`, the Refusals bullet names waiting for the work to end and `§ Initiative conversations`, the two bodies are equal, and `make lint` passes.
</intent-contract>

## Code Map
- `deploy/install.sh:430` — `working_lines FILE ARRAYKEY` prints one row line per working step; unchanged. Add `upgrade_working_advice FILE ARRAYKEY TAG` right after it, printing the three-or-five advice lines exactly as SPEC.md § Design 1 gives them (session lines once when any row's `item_string "$row" kind` is `session`, rows read with `json_array_items "$1" "$2" run_id` as `working_lines` does). No `curl` inside.
- `deploy/install.sh:1432` — activity preflight `[[ -z "$working" ]] || refuse 3 "$working"` → add `"$(upgrade_working_advice "${scratch}/activity.json" working "$new")"` as a second `refuse` argument.
- `deploy/install.sh:1457` — 409 hold `refuse 3 "${working:-…}"` → add `"$(upgrade_working_advice "${scratch}/hold.json" errors "$new")"` as a second argument.
- `deploy/install.sh:466-475` — `resolve_token`: keep the source order and the three `say` lines; add the three `say` lines of SPEC.md § Design 2; `prompt token "GitHub token: " secret || true`; replace the `die` text with the SPEC.md § Design 2 text. `prompt` (`:265`) is not changed.
- `deploy/install.sh:1309-1310`, `:1324-1328` — `setup`/`bmad` exit-3 sites: leave as they are (DR-7).
- `guide/host/upgrade.md:37` — Refusals bullet: replace "Exit 3: a working step runs (or the hold answered 409)." with the SPEC.md § Design 3 sentence (no `/api/v1/instance/upgrade-prepare`, no `./install.sh upgrade` in it); add the "**The registry token.**" bullet right after the Refusals bullet. § Initiative conversations (`:106`) is not edited.
- `deploy/README.md:592` — `<!-- guide:upgrade -->` block: regenerate with `python3 scripts/check_guide.py --write`, never hand-edit.
- `deploy-tests/unit/test_upgrade_guidance.py` — new: AC1–AC9. Import `Folder`, `folder`, `_working`, `_activity`, `_serve_activity`, `_run`, `_upgrade`, `_out`, `_hashes`, `_calls`, `_assert_refused_untouched`, `needs_bash`, `NEW`, `RUN_ID`, `EXIT_WORKING` from `test_upgrade` (as `test_install_token_banner.py` does; re-export the fixture through `__all__`). `folder.env` carries `GHCR_TOKEN`: override with `GHCR_TOKEN=""`, `GITHUB_TOKEN=""` through `_run(**env)`. A session row is `{**_working(), "kind": "session"}`; a 409 uses `SHIM_HOLD_CODE="409"`, `SHIM_HOLD_FILE=<served hold.json>` as `test_upgrade.py:670` does. AC8 appends the `GITHUB_TOKEN=` line to `folder.path / ".env"` before the run.

## Tasks
1. [x] `deploy-tests/unit/test_upgrade_guidance.py` — write AC1–AC9 tests (the names in SPEC.md § Verification); they fail against the current script and docs.
2. [x] `deploy/install.sh` — add `upgrade_working_advice` after `working_lines`.
3. [x] `deploy/install.sh` — pass its output as the second `refuse` argument at the two `cmd_upgrade` exit-3 sites.
4. [x] `deploy/install.sh` — `resolve_token`: three new `say` lines, `|| true` on `prompt`, new `die` text.
5. [x] `guide/host/upgrade.md` — Refusals exit-3 sentence and the new registry-token bullet.
6. [x] `deploy/README.md` — `python3 scripts/check_guide.py --write` to regenerate the `guide:upgrade` block.

## Verification
- `make lint` — must pass (ruff over `deploy-tests`, `scripts/check_guide.py` block identity, the rest).
- `make test` — must pass (incl. `backend-api/tests/unit/test_guide_upgrade_initiatives.py`, `test_guide_host_pages.py`, `test_guide_coverage.py`).
- `bash -n deploy/install.sh` — must pass.
- `make test-deploy-unit` — the lane holding the new tests; per AD-31 a dispatched agent does not run it. The Operator runs it (or the `deploy` workflow) before merge.

## Review focus
- `resolve_token` under `set -euo pipefail`: the `|| true` after `prompt` is the only thing that turns a closed stdin into the `die` line; confirm `install` still behaves the same with a token set or `--no-pull`, and no token value is ever printed.
- The two `refuse 3` sites: advice comes after the row lines (second argument), names `$new`, and the session lines print once and only for kind `session`; `setup`/`bmad` sites untouched; no new `curl`.
- The guide Refusals sentence must hold none of `/api/v1/instance/hold`, `upgrade-prepare`, `./install.sh upgrade` so the order check in `test_guide_upgrade_initiatives.py` stays meaningful; README block regenerated, not hand-edited.
- size: M because 3 non-test files, no public surface, but the ACs need a new test file in a lane (`make test-deploy-unit`) a dispatched agent does not run, so not every AC is observable by an existing command it runs; stories.yaml sets M.

## Do not touch
- `_bmad-output/issues/115/SPEC.md`, `stories.yaml`, `REQUIREMENTS.md`, every `AGENTS.md` (hard rule 1).
- Every existing test file: `deploy-tests/unit/test_upgrade.py`, `test_setup_commands.py`, `test_deploy_install.py`, `test_install_*.py`, `deploy-tests/stack/*`, `backend-api/tests/unit/test_guide_*.py` — the story says no existing test is revised; the new text keeps every pinned substring.
- `deploy/install.sh` `working_lines`, `refuse`, `take_hold`, `release_hold`, `prompt`, and the `setup`/`bmad` exit-3 sites (`:1309-1310`, `:1324-1328`).
- `guide/host/upgrade.md` § Initiative conversations; `backend-api/` source (`instance_activity`, `upgrade-prepare`).
- Test-impact search: backend unit, backend e2e, web-client unit/e2e, dashboard, deploy-tests unit, deploy-tests stack, scripts, `.github` for `working since`, `refused: nothing`, `upgrade-prepare`, `no GitHub token`, `personal access`, `GitHub token`, `Exit 3`, plus SPEC.md § Test impact's list; none found contradicted (hits in `test_upgrade.py`, `test_setup_commands.py`, `test_deploy_install.py:395` (`--no-pull`, unaffected), stack `test_upgrade.py`, `test_guide_upgrade_initiatives.py` pin substrings the change keeps; `test_clone_check_entity.py`, `test_instance_router.py`, `test_upgrade_prepare*.py`, `test_initiative_reopen.py`, `projects-components.test.ts`, `release.yml` concern other text).

## Auto Run Result
- Files changed:
  - `deploy-tests/unit/test_upgrade_guidance.py` (new: AC1–AC9)
  - `deploy/install.sh` (`upgrade_working_advice`; its output as the second `refuse` argument at the two `cmd_upgrade` exit-3 sites; `resolve_token` three `say` lines, `prompt … || true`, new `die` text)
  - `guide/host/upgrade.md` (Refusals exit-3 sentence; "The registry token." bullet)
  - `deploy/README.md` (`guide:upgrade` block regenerated by `python3 scripts/check_guide.py --write`)
- No existing test revised.
- Verification:
  - `make lint` → passed
  - `make test` → passed (16354 backend, 4083 + 929 web-client/dashboard)
  - `bash -n deploy/install.sh` → passed
  - `make test-deploy-unit` → not run (AD-31: a dispatched agent does not run it; the Operator runs it before merge). `upgrade_working_advice` was exercised in isolation with `session` and `agent` rows and printed the SPEC § Design 1 lines.

### Review (stage 3)
- Files patched: none
- Verification re-run: `make lint` → passed; `make test` → passed; `bash -n deploy/install.sh` → passed; `python3 scripts/check_guide.py` → passed (README block identical to the page)
- Residual risks: the new tests in `deploy-tests/unit/test_upgrade_guidance.py` were not run here (`make test-deploy-unit`, AD-31); the Operator runs that lane before merge. On a 409 whose body has no parseable rows, the wait line follows the fallback line "the instance hold answered 409: a step is working" rather than row lines, as SPEC § Design 1 specifies.

## Review Triage Log

### 2027-01-01 — Review pass (tier M, spec said M)
- patch: 0 (high 0, medium 0, low 0)   - bad_spec: 0   - intent_gap: 0
- defer: 0   - reject: 0
- addressed_findings:
  - none
