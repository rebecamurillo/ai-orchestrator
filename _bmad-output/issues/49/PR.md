# fix: a done story file whose frontmatter does not load was planned as not done (#49)

## Defect

Take a story file at the plan's ref whose frontmatter says `status: done`, where another key holds YAML that PyYAML rejects (for example an unquoted `: ` inside a `deferred[].evidence` value, "mapping values are not allowed here"). The planner treated that story as not done. Every row of the story was `planned`, and `start_allowed` was `true`. Pre-flight showed only `… · unknown` on the `existing story files` line, as a `warn` with `fix: null`. Starting the Run sent finished work back to agent sessions, and nothing said why.

## Root cause

`backend-api/src/orchestrator/application/templates/lists.py:180` (`_states_done`, reached from `story_done` at `lists.py:168`) contains `if loaded.root is None: return False`. `load_with_lines` (`application/templates/lines.py:175-191`) returns `root=None` in three cases: PyYAML raised `YAMLError`, the loader raised another exception, or the document loaded but its root is not a mapping. `LoadedYaml` carried only `root` and `line`, so a caller could not tell "did not load" from "loaded, not a mapping". `story_done` read all three as "not done". `rows.py:338` then expanded the frame with planned rows, where spine AD-7 requires `skipped · already done`.

## Fix

- `application/templates/lines.py`: `LoadedYaml` has a new field `loaded: bool = True`. Both `except` branches set it to `False`. A root that loads but is not a mapping keeps `True`. Every existing reader of `.root` and `.line` works as before.
- `application/templates/plan_model.py`: new reason `STORY_FILE_FRONTMATTER_UNPARSABLE = "story file frontmatter does not load"`, added to `FINDING_REASONS`.
- `application/spec_folder.py`: new rule `story_file_text_findings(path, text, story_id)`. It returns one finding when the frontmatter fence opens and closes but its YAML does not load. The finding's item is `"{id}: {path} line {n}"`, where n is the line in the file, and its `file` is the path. The reason is in `RULE_REASONS`, so pre-flight puts the `fail` on the `stories.yaml` line. `_check_list` applies the rule to each story's single matching file, so `POST /spec-folders/validate` reports the same finding as the plan (AD-35).
- `application/templates/lists.py::story_done`: runs the same rule on the file it read and raises through `_refuse`. This is the same path the existing `ambiguous story file` refusal uses, so `POST /runs` answers 422 and pre-flight sets `plan_error`. `_states_done` is unchanged, so the harness-readiness caller does not change.
- `application/findings.py` and `application/finding_explanations.py`: register the code `spec-story-file-frontmatter-does-not-load` and add its explanation. The guide page is generated from the registry.

These stay "not done" as before: no fence, a fence that never closes, an empty file, a root that is not a mapping, no `status` key, and a `status` that is not a word. The API schema does not change, so `contracts/openapi.json` stays the same.

## Tests

- Reproduction (`_bmad-output/issues/49/repro.sh`):
  - `tests/unit/application/templates/test_plan_story_file_unparsable.py` asserts that `story_done` raises a `PlanError` with the new reason, the story id, the file, `line 4`, the `for_each` line and the template.
  - `tests/unit/application/test_spec_folder_story_frontmatter.py` asserts that `check_spec_folder` returns exactly that one finding for the file, and that the spec-folder check and the plan give the same code for the same file.
  - With the production change removed, the run gives 3 failed (`DID NOT RAISE PlanError`, `[] == [...]`). With the change, 3 passed.
- New unit test `tests/unit/application/templates/test_lines_did_not_load.py`: `load_with_lines` reports "did not load" for a parse error and for a construct error, and "loaded" for a sequence and for a mapping.
- Two existing tests were revised under hard rule 1, for the behaviour change ANALYSIS.md declares (issue #49, 2026-12-29). Each one adds one member to a pinned set and keeps every assertion it had:
  - `tests/unit/application/test_spec_folder.py`: `RULE_REASONS` gains the new reason. The test is renamed `test_the_rule_reasons_are_the_six_list_file_reasons_and_the_story_frontmatter_one`.
  - `tests/unit/application/test_findings.py`: `LIST_FILE_REASONS`, the `spec` area set, gains the new reason.
- New end-to-end test `tests/e2e/test_story_file_frontmatter.py`. On a fixture template the test owns, against a real origin, it checks three things:
  - pre-flight answers `start_allowed: false` with a `fail` line coded `spec-story-file-frontmatter-does-not-load` that names the file;
  - `POST /runs` answers 422 with the reason, the code and `path == "1: e1/stories/1-first.md line 4"`;
  - `POST /spec-folders/validate` reports the same code for the same file.
- `make lint` and `make test` pass: backend 16247 passed and 2 skipped, with 100 % branch coverage on domain/application; web-client 4068 passed; dashboard 929 passed.

## Not verified

- The new end-to-end test has never run. In the fix Run, `make e2e` stopped because the disposable `aio-e2e` backend-api container exited 127 at start-up, before any test ran. This review did not run `make e2e`, `make e2e-api` or `make e2e-ui`.
- No one has watched the 422 problem body or the pre-flight `fail` line from a running stack or in the web-client.
- `make durability` and `make openapi` were not run. The API schema does not change.
