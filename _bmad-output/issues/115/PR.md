# feat: upgrade refusal and token prompt say what to do next (#115)

## What changes

`./install.sh upgrade --tag <newer>` run from the deploy folder:

- **Exit-3 refusal.** This covers both sites: the activity preflight, and the instance hold answering 409. The command still exits 3, leaves the folder as it was, and prints `refused: nothing was changed` followed by every row in its current form, `run <id> (<label>) step <path> (<kind>) working since <t>`. After the rows it now prints:
  - always: `each line above is work in flight (an agent turn, a consult or a running step): wait for it to end, then run ./install.sh upgrade --tag <tag> again`;
  - only when at least one row has kind `session`, printed once however many such rows there are: a line saying that when the turn ends the conversation waits for the operator and does not block the hold, then a line giving the order `POST /api/v1/instance/hold`, then `POST /api/v1/instance/upgrade-prepare`, then `./install.sh upgrade --tag <tag>`, after which the step reopens as its next round;
  - always: `this order is documented in the guide page host/upgrade, § Initiative conversations, and in README.md § Upgrading of this folder`.

  The new function `upgrade_working_advice` (`deploy/install.sh`) produces these lines. It makes no API call. `upgrade` still takes only its one hold and never calls `upgrade-prepare`. The exit-3 refusals of `setup`, `setup --reset` and `bmad` are not changed.
- **Registry token.** This is `resolve_token`, shared by `upgrade` and `install`, and it runs only when images are pulled. When neither `GHCR_TOKEN` nor `GITHUB_TOKEN` is set, three new lines follow the existing explanation. They say the token is read from `GHCR_TOKEN`, then `GITHUB_TOKEN`, from the command's shell environment only. They say neither the folder's `.env` nor an earlier `docker login` is used. They say `--no-pull` skips the registry and uses the images already on the machine. Where the token comes from does not change.
- **No token given.** This covers `--yes`, a closed stdin, and an empty answer. Before, a closed stdin ended the script through `set -e` with no `error:` line. Now `prompt … || true` lets the script reach the `die`. The command exits 1 with `error: no GitHub token — set GHCR_TOKEN (or GITHUB_TOKEN) in the shell environment of this command (.env and an earlier docker login are not read), or pass --no-pull to use the images already on this machine`. In `upgrade` this happens before `.upgrade/` is created.
- **Docs.** `guide/host/upgrade.md` and its generated `<!-- guide:upgrade -->` block in `deploy/README.md` now explain the way forward at exit 3: wait for the work in flight and run the same `upgrade` again. For a `session` row they point to § Initiative conversations. A new **The registry token** bullet covers where the token comes from, that `.env` and `docker login` are not used, the exit-1 stop, and `--no-pull`. § Initiative conversations itself is not edited.

## Why

An exit-3 refusal named the working rows and nothing else. It did not say that waiting for the work in flight is the way forward. It did not point to the documented hold → `upgrade-prepare` → `upgrade` order for conversations, and nothing in `install.sh` mentioned `upgrade-prepare`. The registry token was read only from `GHCR_TOKEN` / `GITHUB_TOKEN` in the shell, never from `.env` or an earlier `docker login`, and no doc said so. With stdin closed the script ended on the token explanation alone, naming neither variable nor `--no-pull`. With `--yes` the `die` text did not say the variables come from the shell only and did not name `--no-pull`. The refusals themselves were correct (AD-30): this change is to text and docs.

## Decisions taken without the author

From REQUIREMENTS.md:

- The guidance comes as extra lines after the row lines. The rows are not reworded, so the row format that existing tests and readers rely on is kept.
- Every working row is treated as "wait": `working_steps` reports only work in flight, so a row cannot be a conversation that waits for the operator. The `upgrade-prepare` text is tied to rows of kind `session`, the turns that end in such a wait.
- The `upgrade-prepare` text is printed once per refusal, not once per `session` row.
- The guide reference is printed on every exit-3 refusal of `upgrade`, not only when there is a `session` row.
- The page is named by its guide id (`host/upgrade`, § Initiative conversations) and by the deploy folder's `README.md` § Upgrading. Both are readable offline. No URL is printed.
- The token text changes the shared `resolve_token`, so `install` prints the same wording. Nothing else about `install` changes.
- A closed stdin now ends with an explicit `error:` line and exit 1, the code `die` already uses. No new exit code is added.
- `ui: no`: no web-client or Garden screen changes.
- The tests use the existing `deploy-tests/unit` harness (`install.sh` against shimmed `docker` and `curl`).
- Left out (see Out of scope in REQUIREMENTS.md): a `--prepare` installer flag, reading the token from `.env` or reusing `docker login`, and any change to `instance_activity`, the activity/hold payloads or `upgrade-prepare`.

Added by the spec and the build:

- The exact wording of the four advice lines and of the new `die` message is fixed in SPEC.md § Design.
- `prompt` itself is not changed. Only the `resolve_token` call site gets `|| true`, so the other callers of `prompt` (`gateway_values`) keep their behaviour.
- The new Refusals sentence in the guide contains neither `/api/v1/instance/upgrade-prepare` nor `./install.sh upgrade`. This keeps the in-section order check of `backend-api/tests/unit/test_guide_upgrade_initiatives.py` meaningful.
- The `deploy/README.md` block is generated from the page by `scripts/check_guide.py --write`, not edited by hand.

## Tests

All of the new tests are in one new file, `deploy-tests/unit/test_upgrade_guidance.py`. They are deploy-tests unit level: `install.sh` runs against the shims and fixtures of `deploy-tests/unit/test_upgrade.py`, with no Docker and no stack.

| AC | Test |
| --- | --- |
| AC-1 | `test_a_working_agent_row_refuses_with_the_row_and_the_wait_line`: one `agent` row gives exit 3, `refused:`, the row line exactly as before and then the wait line; folder untouched, no `.upgrade/` |
| AC-2 | `test_a_session_row_names_the_prepare_order_and_the_guide[1, 2]`: hold → `upgrade-prepare` → `./install.sh upgrade` in that order, `Initiative conversations` and `host/upgrade` named; the session lines appear once when there are two `session` rows |
| AC-3 | `test_rows_without_a_session_do_not_name_upgrade_prepare`: `agent` + `consult` rows give no `upgrade-prepare`; the wait line and guide line are present |
| AC-4 | `test_a_409_hold_with_a_session_row_gives_the_same_advice`: the hold answers 409 with a `session` row; exit 3, same advice, no `DELETE`, no `pg_dump`, folder untouched |
| AC-5 | `test_no_run_calls_upgrade_prepare[agent, session, agent-consult, hold-409, success]`: no recorded `curl` call to `upgrade-prepare`, at most one `POST …/instance/hold` |
| AC-6 | `test_the_token_prompt_names_the_variables_the_shell_and_no_pull`: with both tokens empty and a typed token, stdout names `GHCR_TOKEN`, `GITHUB_TOKEN`, `.env`, `docker login` and `--no-pull` before the login |
| AC-7 | `test_no_token_exits_1_with_an_error_naming_variables_and_no_pull[closed-stdin, yes]`: exit 1, an `error:` line naming both variables and `--no-pull`, no `.upgrade/` |
| AC-8 | `test_a_token_in_the_env_file_is_not_used`: a `GITHUB_TOKEN` in `.env` only still gives exit 1; the `error:` line names `.env`; no `docker login`; the value never printed |
| AC-9 | `test_the_upgrade_page_and_the_readme_block_document_the_token_and_exit_3`: the page and the README block name the token source, `--no-pull`, the exit-3 wait and § Initiative conversations, and are identical |

No existing test was changed. SPEC.md § Test impact lists the existing tests that pin this text (`deploy-tests/unit/test_upgrade.py`, `test_setup_commands.py`, `test_deploy_install.py`, `deploy-tests/stack/test_upgrade.py`, `backend-api/tests/unit/test_guide_upgrade_initiatives.py`, `test_guide_host_pages.py`). None needed a revision: each pins substrings that are still printed, or behaviour this change does not touch.

## Not verified

- **`make test-deploy-unit` was not run.** That means no command of this Run executed the new `deploy-tests/unit/test_upgrade_guidance.py`, or the existing deploy-tests that cover `install.sh` (`test_upgrade.py`, `test_setup_commands.py`, `test_deploy_install.py`, …). Under AD-31 a dispatched agent does not run that lane. It needs the Operator (`make test-deploy-unit`) or the `deploy` workflow by `workflow_dispatch` before merge. The implement and review stages also did not confirm that the new tests failed before the implementation.
- **The stack lane (`deploy-tests/stack`) was not run.** That includes `deploy-tests/stack/test_upgrade.py`, which checks exit-3 substrings against a real instance.
- **What was run:** `make lint` (including `scripts/check_guide.py`, page and README block identical), `make test` and `bash -n deploy/install.sh`. The implement and review markers report all three as passed.
- **No e2e cases were added.** No acceptance criterion can be reached through the API or the UI (`.auto/e2e.md`), and `make e2e-api` / `make e2e-ui` were not run for this change.
- **Not tried by hand:** the new text on a real host, at an interactive terminal, or with `install` (which shares `resolve_token`).
