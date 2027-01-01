---
status: done
---

## Auto Run Result

Status: done

Root cause as ANALYSIS.md names it (`agent_consult_review.py` `approval_error`, the
`path not in anchors` refusal). `approval_error` now refuses, in order: an anchor or the
architecture spine (`IS_ANCHOR`), an absolute path, a `..` segment or a path outside a
`workdir` row's folder (`OUTSIDE`), and a path outside the frozen set that is not a regular
file in the Run worktree, read through the existing `Workspace` port (`MISSING`). `NOT_FROZEN`
is removed. A frozen file is still accepted with no existence check.

Files changed:

- `backend-api/src/orchestrator/application/steps/agent_consult_review.py`: the fix and the
  module docstring.
- `backend-api/tests/unit/application/test_consult_approval_run.py`: the three revisions
  declared under Blast radius, plus the module docstring. `test_a_file_that_is_not_frozen_is_never_approved`
  is renamed `test_a_missing_file_is_never_approved` and expects `approved file does not exist`.
  `test_one_bad_path_fails_the_whole_consult` expects `approved file does not exist`.
  `test_a_hub_row_refuses_a_path_outside_its_workdir_even_when_frozen` expects
  `approved file is outside the working directory`. Each names issue #71 and the decision of
  2027-01-01.
- `ia-agents-skills/senior-consult/SKILL.md`: the sentence at lines 115-116. The phrases
  that tests pin are kept.
- `backend-api/tests/e2e/test_consult_approval_unfrozen.py` (new; `e2e: yes`). It uses the
  gates fixture with an existing `tests/test_notify.py` and a scripted senior scenario laid
  over it, and a Repository with no `test_globs`. The workflow is the suite's own
  `story.yaml` with a `consult {on: [blocked]}` block added to `build`, called by the suite's
  own `epic.yaml`. It asserts that the build row reaches `done` with no `blocked` record,
  that `senior_accept` (naming the file and the reason) and `senior_answer` (mode `session`)
  are recorded, and that `accepted_paths` lists the file. A guard test pins the build row's
  seq that the decision path was written for. No shared fixture, template file or existing
  test is edited.

Commands run:

- `sh _bmad-output/issues/71/repro.sh` → 11 passed.
- `git diff 209296e8e -- repro.sh repro-files.txt tests/unit/application/test_consult_approval_unfrozen.py` → unchanged.
- `make lint` → exit 0.
- `make test` → exit 0 (backend 16449 passed, 2 skipped, 100 % domain/application branch
  coverage; web-client 4083 passed; dashboard 929 passed).
- The new e2e module, against a disposable `aio-e2e` stack (the `make e2e` compose files and
  `.env.e2e`, torn down with `down -v`), pytest on that module only → 4 passed. With
  `agent_consult_review.py` reverted to HEAD in the image → 3 failed (the build row parks
  `blocked`), so the case catches the defect.
- The full `make e2e` was not run.

Environment notes, not part of the change:

- On this machine, `up --build` reused a cached image layer holding the host's
  `backend-api/.venv`. The root `.dockerignore` excludes only a root-level `.venv`, and the
  container exited 127 at `alembic`. The image was built with `--no-cache` from a clean copy
  of the tree.
- The host can write `/work`, so `GatesFixture` took its "on this host" route. Pytest was run
  with a `PATH` that has no `git` so that it took the container route.
