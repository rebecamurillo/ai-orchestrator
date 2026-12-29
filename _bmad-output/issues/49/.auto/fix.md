---
status: done
---

## Auto Run Result

Status: done

The root cause named in ANALYSIS.md is confirmed: `lists.py::_states_done` read "YAML did not
load" as "not done" because `LoadedYaml` could not tell it from "loaded, not a mapping". The fix
follows the planned steps 1–5:

- `LoadedYaml.loaded` (default `True`) is `False` only when the text did not load as YAML at all.
- New reason `STORY_FILE_FRONTMATTER_UNPARSABLE = "story file frontmatter does not load"` is in
  `FINDING_REASONS` and `RULE_REASONS`. Its code is `spec-story-file-frontmatter-does-not-load`,
  and it has its own explanation.
- `spec_folder.story_file_text_findings(path, text, story_id)` is the one rule (AD-35). It finds
  a fence that opens and closes around YAML that does not load, and names
  `"{id}: {path} line {n}"`, where n is the line in the file. `_check_list` applies it to each
  story's single match, and `story_done` raises it through `_refuse`, the same way it raises
  `ambiguous story file`. `_states_done` is unchanged, so the harness-readiness caller is
  unchanged too.
- No API schema change, so the contract does not change.

### Files changed

- backend-api/src/orchestrator/application/templates/lines.py
- backend-api/src/orchestrator/application/templates/plan_model.py
- backend-api/src/orchestrator/application/templates/lists.py
- backend-api/src/orchestrator/application/spec_folder.py
- backend-api/src/orchestrator/application/findings.py
- backend-api/src/orchestrator/application/finding_explanations.py
- backend-api/tests/unit/application/test_spec_folder.py: revised under hard rule 1. This is
  ANALYSIS.md's declared behaviour change: `RULE_REASONS` gains the seventh reason. The test is
  renamed `..._six_list_file_reasons_and_the_story_frontmatter_one` and cites issue #49.
- backend-api/tests/unit/application/test_findings.py: revised under hard rule 1. This is the
  declared behaviour change: `LIST_FILE_REASONS` gains the new `spec` reason, and the change
  cites issue #49.
- backend-api/tests/unit/application/templates/test_lines_did_not_load.py (new): covers
  "did not load" versus "loaded, not a mapping".
- backend-api/tests/e2e/test_story_file_frontmatter.py (new, e2e: yes). It uses a real origin
  with a done story file whose YAML does not load. Pre-flight must answer
  `start_allowed: false` with a `fail` line coded `spec-story-file-frontmatter-does-not-load`
  that names the file. `POST /runs` must answer 422 with the same reason and code.
  `POST /spec-folders/validate` must report the same code for the same file. The Template is
  owned by the test.

repro.sh, repro-files.txt and the files it lists are unchanged.

### Commands

- `sh _bmad-output/issues/49/repro.sh`: passed (3 passed).
- `make lint`: passed (exit 0).
- `make test`: passed (exit 0). Backend: 16247 passed, 2 skipped; domain/application branch
  coverage 100 %. web-client: 4068 passed. dashboard: 929 passed.
- `make e2e`: did not run any test. The disposable `aio-e2e` backend-api container exited with
  127 (command not found) at start-up, and the target then tore the stack down. Nothing else was
  running on the host, so nothing was stopped. The new e2e file therefore passes lint but has not
  been run.
