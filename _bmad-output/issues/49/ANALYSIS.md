---
e2e: yes
---

# Issue #49: the planner treats a done story file whose frontmatter does not parse as not done

## Symptom

A story file that exists at the plan's ref, with `status: done` in its frontmatter, gets
planned for a full rebuild when another key in that frontmatter is not valid YAML. The
report's case is an unquoted `: ` inside a `deferred[].evidence` value, which PyYAML rejects
with "mapping values are not allowed here". `POST /runs/preflight` shows the file as
`… · unknown` on the `existing story files` line. That line is a `warn` with `fix: null`.
Every row of the story is `planned` and `start_allowed` is `true`. Starting the Run
re-dispatches finished work to agent sessions, and nothing tells the operator why.

## Expected and actual

- **Expected.** If the story file exists and its frontmatter fence opens and closes, but the
  text inside will not load as YAML, the plan refuses. The `PlanError` names the story, the
  file and the line inside the file where loading stopped, the same way the plan already
  refuses two files for one story (`ambiguous story file`, `lists.py:161-163`). Pre-flight
  then shows a `fail` line carrying the finding's code and guide, so `start_allowed` is
  `false`. `POST /runs` answers 422 naming the template, version, `for_each` line and the
  story, and `POST /spec-folders/validate` reports the same finding for the same files
  (AD-35). The triage comment of 2026-12-25 settles this scope: "a plan refusal naming the
  file and the line, like the existing refusal for two matching files".
- **Actual.** `story_done` returns `False`, `rows.py` plans the story's frame as not done, and
  every row is `planned`. Pre-flight still builds a plan, and the only sign is the word
  `unknown` on a warning line.

Frontmatter that loads but says nothing useful is outside this defect, and those cases stay
"not done" as they are pinned today: no fence, a fence that never closes, an empty file, a
root that is not a mapping, no `status` key, and a `status` that is not a word. Only "the
fence is there but the YAML inside does not load" changes.

## Root cause

`backend-api/src/orchestrator/application/templates/lists.py:174-182`:

```python
def _states_done(text: str) -> bool:
    """`status: done` in the file's YAML frontmatter, and nothing else."""
    body = _frontmatter(text)
    if body is None:
        return False
    loaded = load_with_lines(body)
    if loaded.root is None:
        return False
    return loaded.root.get(STATUS_KEY) == DONE_STATUS
```

The first wrong step is line 180, `if loaded.root is None: return False`.
`load_with_lines` (`application/templates/lines.py:175-191`) never raises. It returns
`LoadedYaml(None, _error_line(error))` when PyYAML raises `YAMLError` (line 186), and
`LoadedYaml(None, FIRST_LINE)` both for any other loader exception (line 188) and for a
document whose root is not a mapping (line 191). Line 180 reads all of these as one answer,
"not done", so a file whose YAML failed to load counts as unfinished. That `False` goes
through `story_done` (`lists.py:168`, `return text is not None and _states_done(text)`) into
`rows.py:338` (`done = story_done(...)`). There the frame is expanded with planned rows
instead of `skipped · already done` (spine AD-7: "a Story whose file is already `done` at
`plan_ref` has its frame planned `skipped · already done`").

`LoadedYaml` (`lines.py:156-160`) holds only `root` and `line`. A caller cannot tell "did not
load" (line 186/188) from "loaded, not a mapping" (line 191) without the error line, which is
why every reader of a story file falls back to the same answer. The pre-flight renderer has
the same gap: `application/preflight/lists.py:205-207` turns the failure into `None`, and
`_existing_for` (`preflight/lists.py:156`) prints that as `unknown`. That accounts for the
`warn` with `fix: null` in the report.

No fix exists on this branch. `git log -L174,182:…/lists.py` shows the function unchanged
since `ca754cba story 4-2: Pure planner plan_run`, and `HEAD` equals `origin/main`
(`76b27d63`).

## Reproduction

- **Level:** unit. `story_done` is pure and reads through `PlanReader` over the shared
  `tests/unit/fakes/git.py::FakeGit`, which is the "unit test on `story_done` with a fake
  reader" the triage asks for.
- **File (new):** `backend-api/tests/unit/application/templates/test_plan_story_file_unparsable.py`.
  It reuses the `frame()`, `reader()` and `listing_git()` shapes of `test_plan_lists.py`. A new
  file is used because existing test files are protected.
- **Case:** `DIRECTORY/3-a.md` = `"---\nstatus: done\ndeferred:\n  - evidence: a: b\n---\n\n# A story\n"`.
- **Failing assertion today:** `with pytest.raises(PlanError) as raised: story_done(reader(git), frame(), DIRECTORY, "3", LINE)`.
  Today the call returns `False` and raises nothing. The test then checks
  `raised.value.reason == STORY_FILE_FRONTMATTER_UNPARSABLE`,
  `raised.value.item` naming story `3`, the file `DIRECTORY/3-a.md` and the file line (`4`),
  `raised.value.file == f"{DIRECTORY}/3-a.md"`, and `raised.value.line == LINE`.
- **Companion cases in new files, failing today as well:**
  - `tests/unit/application/test_spec_folder_story_frontmatter.py`: `check_spec_folder(clean() | {"e1/stories/1-first.md": <bad frontmatter>})` returns exactly one finding with the new reason and `file == "e1/stories/1-first.md"`. Today it returns `[]`.
  - `tests/unit/application/test_spec_folder_story_frontmatter.py`: the route and the plan agree. The same fixture goes through `POST /spec-folders/validate` and through `story_done`, and both give the same code, like `test_spec_folders_router.py::test_the_route_and_the_plan_report_the_same_defect`.
  - `tests/unit/application/templates/test_lines_did_not_load.py`: `load_with_lines("a: b: c\n")` reports "did not load", and `load_with_lines("- x\n")` reports "loaded, not a mapping".

## Fix

1. **`application/templates/lines.py`:** add one field to `LoadedYaml`, for example
   `loaded: bool = True`. Set it to `False` in the two `except` branches (lines 186 and 188)
   and leave it `True` for a non-mapping root (line 191). `LoadedYaml` is built only in this
   file, and every reader of `.root` and `.line` keeps working as before.
2. **`application/templates/plan_model.py`:** add the reason
   `STORY_FILE_FRONTMATTER_UNPARSABLE = "story file frontmatter does not load"` and append it
   to `FINDING_REASONS`.
3. **`application/spec_folder.py`, where the rule lives (AD-35).** Add
   `story_file_text_findings(path, text, story_id) -> list[PlanError]`. It returns one finding
   when the frontmatter fence opens and closes but `load_with_lines(body).loaded` is `False`,
   with `item = "{story_id}: {path} line {body_line + 1}"` and `file = path`. It returns no
   finding in every other case. Then:
   - Add the reason to `RULE_REASONS`, so pre-flight puts the `fail` on the `stories.yaml`
     line, as it does for `ambiguous story file`.
   - In `_check_list`, call the new function for each story's single match whose text is in
     `files`. This lets `POST /spec-folders/validate` and the plan report the same finding
     (AD-35: "every spec-folder rule pre-flight and `plan_run` apply"), and the docstring line
     "Story-file texts are never read" changes to say they are read for this one rule.
4. **`application/templates/lists.py::story_done`:** after reading `text`, run
   `story_file_text_findings` and `raise _refuse(frame, found[0], line)` when it finds
   something, the same pattern as lines 161-163. `_states_done` stays a pure bool, so the
   harness-readiness caller is unchanged.
5. **`application/findings.py` and `application/finding_explanations.py`:** register the code
   `spec-story-file-frontmatter-does-not-load` (area `spec`, the slug of the reason), and add
   one explanation sentence. The guide page `errors/<code>.md` is generated from `REGISTRY` by
   `tools/build_guide.py`, so no hand-written page is needed.

This removes the cause, not only the symptom. The decision "does this file's frontmatter
load?" becomes an explicit answer of the YAML reader, and the plan refuses at the one place
it decides "already done". Today that place collapses the answer into "not done". The
refusal lands before any row is persisted, so no agent session is ever dispatched. The plan
no longer gives a quiet `unknown`; it fails on a named file and line.

What the fix leaves out, on purpose:
- **Column.** `LoadedYaml` carries only a line. The triage scope asks for file and line, and
  a column would need another field for no routing gain.
- **The writing-side check.** The issue's second bullet asks for a check in the review or
  commit-story row. The triage marks it as "a separate improvement", and it is new behaviour
  rather than this defect (see the last section).

The fix changes no API schema. `PlanErrorOut` and `ProblemError` already carry `reason`,
`item` and `path`, so `contracts/openapi.json` does not change and `pnpm gen:api` is not
needed.

## Blast radius

**Callers of what the fix changes.**

- `story_done`, which now raises `PlanError` for a story file whose YAML does not load:
  - `backend-api/src/orchestrator/application/templates/rows.py:338`. This is the walker's
    frame expansion. A `PlanError` raised there already propagates, as `ambiguous story file`
    does, to:
    - `api/routers/run.py:106`, which answers 422 `invalid plan` with `plan_error_problems`;
    - `application/use_cases/preflight.py:195` and `:231`, which set `plan_error`. From there,
      `preflight/checks.py:358` (`list_error_target`) and `preflight/lists.py:90,109` put it
      on the list line;
    - `api/routers/harness_readiness.py:93`, which answers 422. The readiness fixture writes a
      well-formed story file, so this route does not change.
- `_states_done` is unchanged, and so are its callers: `lists.py:168` and
  `application/use_cases/harness_readiness_evaluate.py:45,214`.
- `LoadedYaml` gains a defaulted field. It is constructed only at `lines.py:186,188,190,191`.
  The readers of `load_with_lines` do not change, because `.root` and `.line` are untouched:
  `templates/calls.py:207,241`, `templates/validate.py:99`, `templates/lists.py:179`,
  `rules/consult.py:165`, `use_cases/template_folder.py:171`, `use_cases/initiatives.py:150`,
  `use_cases/initiative_facts.py:136`, `use_cases/initiative_reopen.py:95`,
  `use_cases/initiative_next.py:174`, `preflight/lists.py:205`, `steps/gate_verdict.py:67` and
  `story_file.py:74`.
- `check_spec_folder` and `_check_list` gain one finding kind:
  - `templates/lists.py:103` (`read_list`) passes only the list file, never story texts, so
    nothing changes there;
  - `api/routers/spec_folders.py:42` (`validate_spec_folder`) now also reports the new
    finding when the body holds a story file whose YAML does not load. The same reaches the
    MCP spec-folder tool, which posts to this route.
- `story_file_findings` is unchanged. Its callers are `lists.py:161` and `spec_folder.py:207`.
- `RULE_REASONS` gains the reason. Its reader is `preflight/checks.py:358`.
- `FINDING_REASONS` (`plan_model.py:77`) and `CODE_BY_REASON` (`findings.py:106`) gain one
  entry. Their readers are `findings.py:162,167,254,271`, `tools/build_guide.py:80-84`
  (one more generated page) and `finding_explanations.py:16` (`EXPLANATIONS`, one more
  entry).

**Existing tests that pin the behaviour, and what happens to each.**

- `tests/unit/application/templates/test_plan_lists.py`:
  - `test_a_story_file_that_states_no_terminal_status_is_not_done[empty, no frontmatter, unterminated, not a mapping, no status, status not a word]`:
    unchanged. None of the six texts fails to load as YAML: `- not a mapping` loads as a
    sequence and `status: [done]` loads as a mapping. They stay `False`, and that is the
    reason the fix separates "did not load" from "not a mapping".
  - `test_a_story_whose_file_states_done_is_done`,
    `test_a_story_whose_file_states_something_else_is_not_done`,
    `test_a_story_with_no_file_at_all_is_not_done`,
    `test_a_markdown_file_in_a_folder_named_after_the_story_is_not_the_storys_file`,
    `test_a_nested_file_does_not_make_a_story_ambiguous_either`,
    `test_another_storys_file_in_the_same_folder_is_not_this_ones`,
    `test_a_file_that_is_not_a_story_file_is_ignored`,
    `test_two_files_matching_one_story_are_a_plan_error` and
    `test_a_story_file_the_listing_names_but_the_tree_does_not_hold_is_not_done`: unchanged.
    The `plan_fixtures.story_file()` frontmatter is valid YAML, and a missing text never
    reaches the parse.
- `tests/unit/application/templates/test_plan_shipped.py:298` (ambiguous story file): unchanged.
- `tests/unit/application/test_spec_folder.py`:
  - `test_the_rule_reasons_are_the_six_list_file_reasons` pins `RULE_REASONS` exactly.
    **Declared behaviour change.** Old: six reasons. New: seven, adding
    `STORY_FILE_FRONTMATTER_UNPARSABLE`. Revise only that set literal under hard rule 1, citing
    issue #49 and this analysis with its date. The test name says "six", so a renamed
    replacement goes in the same commit. The AD-17 `protected_path` park brings the diff to
    the Operator.
  - `test_a_clean_folder_has_no_finding`, `test_two_files_for_one_story_are_ambiguous`,
    `test_story_files_exclude_recursive_listings_and_other_ids` and the other list-rule tests:
    unchanged. Their story texts are `"x"`, which has no fence and so is not a parse failure.
- `tests/unit/application/test_findings.py`:
  - `test_areas_split_the_list_file_reasons_from_the_rest` reads the module-level
    `LIST_FILE_REASONS` set (line 27), which is the area `spec` list. **Declared behaviour
    change.** Old: seven list-file reasons are `spec`. New: the eighth, the story file
    frontmatter reason, is `spec` too. Revise only that set literal, under the same
    conditions.
  - `test_the_registry_is_the_reason_codes_plus_the_refusals`,
    `test_every_reason_is_mapped_and_every_value_registered`,
    `test_each_code_is_area_and_slug_of_its_message`,
    `test_message_is_the_reason_text_and_explanation_is_present` and
    `test_every_code_constant_is_registered`: unchanged. They pass once the code and the
    explanation are registered, because they iterate over `FINDING_REASONS`.
- `tests/unit/application/templates/test_plan_model.py::test_every_plan_reason_is_a_sentence_an_operator_reads[*]`:
  unchanged. It gains one parametrized case, which passes.
- `tests/unit/application/preflight/test_lists.py`:
  - `test_existing_story_files_unknown_status_when_the_frontmatter_has_none`,
    `test_existing_story_files_warns_a_match_with_its_status`,
    `test_story_status_none_without_frontmatter`,
    `test_story_status_none_when_the_fence_never_closes` and
    `test_story_status_none_when_no_status_key_is_present`: unchanged. They call the line-10
    renderer directly with a built `Plan`. That renderer stays as it is, because with the fix
    a story whose YAML does not load never produces a plan (`plan not built` → `skip`).
- `tests/unit/application/test_preflight_finding_codes.py`, `tests/unit/test_finding_codes_api.py`,
  `tests/unit/test_spec_folders_router.py`, `tests/unit/test_mcp_spec_folder_tool.py` and
  `tests/unit/test_story_file.py`: unchanged. Their fixtures use other reasons, or story texts
  without a fence or with valid YAML.
- `tests/unit/application/test_harness_readiness_evaluate.py::test_story_file_line_passes_when_the_story_file_states_done`:
  unchanged, because `_states_done` is unchanged.
- `tests/unit/application/templates/test_template_lines.py`, `test_lines_non_yaml_errors.py`,
  `test_loader_bool_keys.py` and `test_template_lines_nested.py`: unchanged. They assert
  `.root` and `.line`, never the full `LoadedYaml`, so the defaulted field does not affect
  them.
- e2e (`backend-api/tests/e2e/`): `test_hub_run.py`, `test_uj3.py`, `test_answer_signal.py`,
  `test_initiative_advance.py` and `test_agent_connection.py` (its CAP-3 spec-folder check
  uses `spec-duplicate-entry-id`): unchanged. Every story file they write has valid
  frontmatter. No skipped, `xfail` or fixme test touches these names.

`Search: backend unit (pytest tests/unit), e2e-api (tests/e2e), web-client src for plan_error, findings registry and guide build, for story_done, _states_done, load_with_lines, LoadedYaml, check_spec_folder, story_file_findings, RULE_REASONS, FINDING_REASONS, CODE_BY_REASON, AMBIGUOUS_STORY_FILE, spec-ambiguous-story-file, "ambiguous story file", existing story files, unknown, _story_status; 30 callers, 2 tests revised (39 named tests and test files checked, others unchanged)`

## End to end

`e2e: yes`. The defect is reachable through the API: `POST /api/v1/runs/preflight` and
`POST /api/v1/runs` plan from a repository's remote, and `POST /api/v1/spec-folders/validate`
answers the same rule. The repository has an end-to-end suite, `make e2e-api` (httpx scenarios
in `backend-api/tests/e2e/`, run in the disposable `aio-e2e` stack by `make e2e`). A new e2e
file pushes a `stories.yaml` and one story file with `status: done` and YAML that does not
load to the test origin, then asserts three things:
- preflight returns `start_allowed: false` with a `fail` line carrying
  `code: spec-story-file-frontmatter-does-not-load` and the file path;
- `POST /runs` answers 422 with the same reason;
- `POST /spec-folders/validate` on the same files returns the same code.

Following hard rule 6, it covers this behaviour on a fixture template the test owns, never on
shipped template content.

## Ignored from the issue

- "The writing side: the story's review or commit-story row could check that the file it
  leaves parses." This is new behaviour for a template row or executor, not this defect. The
  2026-12-25 triage calls it "a separate improvement", and it belongs to the
  issue-improvement workflow.
- "a preflight `fail` (or needs consent)". The "needs consent" alternative is not taken. The
  triage chooses a plan refusal, which pre-flight already renders as `fail`.
- "naming the file, line and column". The column is left out (see Fix); the triage scope is
  file and line.
- Related issues #3 and #4 are context only and were not analysed.
- issue.md asked for no change to tools, credentials, tests, CI, rules or this workflow, and
  for no command to be run or anyone to be contacted.
