# fix: senior approval of an existing test outside the frozen set is refused (#71)

## Defect

At a `blocked` stop, the consult senior approved (`approved_files`) an existing test file that the story requires revising. When that file was not in the frame's frozen set, the consult failed closed. The row parked `blocked` with `<question> · consult failed: approved file is not a frozen test file: <path>`, and a person had to unblock a story the senior had already judged. It happened every time the Repository was registered without `test_globs`, because the frozen set then holds no test file at all (the Run that fixed #97, 2026-12-31).

## Root cause

`backend-api/src/orchestrator/application/steps/agent_consult_review.py:123` (origin/main), in `approval_error`: `if outside or path not in anchors: return NOT_FROZEN`. Being in the frozen set (`run_env.anchors`) was treated as a condition for approval. Hard rule 1 only requires a *named existing test file*. The test part of `anchors` is only the files that matched `test_globs` at the frame's first attempt, so it is empty when `test_globs` is blank. The same line was also the only place a missing file was refused, and only as a side effect.

## Fix

`approval_error` (`agent_consult_review.py:121`) now refuses, in this order:

- an anchor (`is_document`) or the architecture spine (basename `ARCHITECTURE-SPINE.md`, a constant local to this module): `approved file is an anchor: <path>`. The spine is not added to `protected_paths.DOCUMENTS`, so `protected_path` stops and `push_anchors` do not change.
- an absolute path, a `..` segment, or, on a `workdir` row, a path not under `{workdir}/`: `approved file is outside the working directory: <path>`.
- a path outside the frozen set that is not a regular file in the Run worktree. It is read through the existing `Workspace` port (`read_lenient`, rooted at the run worktree), so a directory counts as missing: `approved file does not exist: <path>`.

A frozen file is still accepted with no existence check. `NOT_FROZEN` is removed. `answered`, `apply_consult` and `protected_paths` are unchanged. An accepted unfrozen file is added to `frame_accepts` and recorded in `senior_accept`. It exempts nothing, because `protected_paths.check` reports only anchors. The module docstring and `ia-agents-skills/senior-consult/SKILL.md` now state the new rule. The SKILL.md phrases that tests pin are kept. Hard rule 1, AD-17 and `DBOS_APPLICATION_VERSION` are unchanged. This follows the Operator's decision of 2027-01-01 on the issue (option 1).

## Tests

- Reproduction: `backend-api/tests/unit/application/test_consult_approval_unfrozen.py`, run by `_bmad-output/issues/71/repro.sh`. It has 11 cases: an existing unfrozen file accepted with a non-empty frozen set, with an empty one, mixed with a frozen file, and on a hub row; a missing file, one missing among several, a directory, a path outside a hub row's workdir, `../` and absolute paths, and an existing architecture spine all refused. With `agent_consult_review.py` reverted to HEAD, all 11 fail. With the fix, all 11 pass.
- Existing tests revised in `backend-api/tests/unit/application/test_consult_approval_run.py`. Each revision cites issue #71 and the Operator decision of 2027-01-01, and each path is still refused:
  - `test_a_file_that_is_not_frozen_is_never_approved` is renamed `test_a_missing_file_is_never_approved`. It expects `approved file does not exist: tests/new.py`.
  - `test_one_bad_path_fails_the_whole_consult` expects `approved file does not exist: tests/new.py`.
  - `test_a_hub_row_refuses_a_path_outside_its_workdir_even_when_frozen` expects `approved file is outside the working directory: tests/a.py`.
  - The module docstring states the new rule.
- End to end: `backend-api/tests/e2e/test_consult_approval_unfrozen.py` (new). It registers a Repository with no `test_globs` and uses an existing `tests/test_notify.py`, an agent that blocks and a scripted senior that approves that file. It uses fixture copies of the suite's own `story.yaml`/`epic.yaml`, never a shipped template. It asserts that the build row reaches `done` with no `blocked` record, that `senior_accept` (naming the file and its reason) and `senior_answer` (mode `session`) are recorded, and that `accepted_paths` lists the file.
- `make lint`: exit 0. `make test`: exit 0 (backend 16449 passed, 2 skipped, 100 % branch coverage of domain/application; web-client 4083 passed; dashboard 929 passed).

## Not verified

- The e2e module was not run in this review. The fix Run reports 4 passed in a disposable `aio-e2e` stack, and 3 failed with the production change reverted. The full `make e2e`, `make e2e-ui` and `make durability` were not run.
- A path that is a symlink inside the worktree is accepted if its target is a regular file (`read_lenient` follows links). No test covers it. The resulting `frame_accepts` entry exempts nothing from a `protected_path` stop.
- No live harness (claude, codex, opencode) senior was run against the revised SKILL.md wording.
