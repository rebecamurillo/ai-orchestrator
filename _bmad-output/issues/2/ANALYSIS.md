---
e2e: yes
---

# Issue #2: an AD-17 accept is a Run-wide, permanent grant

## Symptom

On a long Run, one `continue` on a `protected_path` park (or one senior `accept` / approval)
exempts the accepted file from every later AD-17 check, for every row of the Run. On hub Run
`01a0d2aa` the list reached 17 paths by epic 6. Story `wave1-core-events-03` then removed
assertions from `client/src/hooks/auth/index.test.tsx`, a file accepted in an earlier story,
and no park was raised. Only the additive file in the same commit was shown for review.

## Expected and actual

Expected, from spine AD-17 (`_bmad-output/architecture/ARCHITECTURE-SPINE.md:308`): "Files in
`run.accepted_paths[]` (written by `continue` on `protected_path`, with the attempt) are
excluded from every later check **in the same story frame**". The Operator's triage
(2026-12-25, updated 2026-12-31) states the scope:

- an accept taken while a row **inside a story frame** is parked holds for that story frame only;
- an accept taken while a row **outside any loop** is parked holds for later rows outside any
  loop of the same Run, and never for a row inside a story frame;
- accepts recorded before the fix are read as Run-wide, and the API field `accepted_paths`
  keeps its `list[str]` shape;
- the `writes` exemption from #120 is separate and does not change.

Actual: accepts are stored as one flat `tuple[str, ...]` on the Run, with no frame. Every
executor subtracts the whole list on every check, in every frame. An accept in
`epics[0].stories[0]` therefore exempts the same file in `epics[5].stories[2]`.

## Root cause

The first wrong step is the write. It drops the frame of the row the accept answers, even
though that row is available in the function:

`backend-api/src/orchestrator/application/use_cases/signal_effects.py:152-156`
```python
    set_row(ports, row, status=step_transition(row.status, "continue_accept"))
    accepted = signals.accepted_files(signal.payload)
    if not accepted:
        return Effect()
    return Effect(run_update={"accepted_paths": run.accepted_paths + accepted})
```
`row` is the parked `StepRun`. Its `frame` (`domain/entities/step_run.py:49-50`, "the
innermost `…stories[n]` / `epics[n]` prefix of `path`, or `None` outside a frame") is never
recorded. The senior's accept and approval path does the same thing, and its docstring says
the Run-wide scope is intended, which contradicts AD-17:

`backend-api/src/orchestrator/application/use_cases/apply_consult.py:116-117` (docstring at :15,
"Run-wide, as the Operator's `continue` is.")
```python
    added = tuple(path for path in files if path not in run.accepted_paths)
    updated = set_run(ports, run, accepted_paths=(*run.accepted_paths, *added))
```

The storage cannot hold a scope: `domain/entities/run.py:88` has
`accepted_paths: tuple[str, ...] = ()`, and `infrastructure/db/environment.py:91` copies it into
`RunEnvironment.accepted_paths` (`application/steps/context.py:135`). Every check then
subtracts the whole list, whichever row it is checking:

`backend-api/src/orchestrator/application/steps/agent_tail.py:272-278`
```python
        hits = protected_paths.check_interactive(
            changes, environment.anchors, environment.accepted_paths, ()
        )
    else:
        allowed = (*environment.accepted_paths, *protected_paths.declared(ctx.row.with_resolved))
        hits = protected_paths.check(changes, environment.anchors, allowed)
```
The same happens at `steps/git_commit.py:132` and `:167` (commit-guard), `steps/git_merge_edits.py:54`,
`steps/git_push.py:184` and `use_cases/conversation_close.py:33`.

How this produces the symptom: the story frame's frozen test set is rebuilt for each frame from
`frame_first_start_sha`. A file that existed before frame 2 is therefore an anchor again in
frame 2. But `allowed` still contains the path accepted in frame 1, so `check` removes it from
the hits, returns nothing, and the row routes on with no park.

Not already fixed: `git log -S accepted_paths origin/main -- backend-api/src` shows only
earlier writers and readers (b98ca7bc, f78de863, e2a7367e, 5da0e162, c4c57a1d). None of them
scopes the list, and HEAD 7e60b03b still has the code quoted above.

## Reproduction

- **Level:** unit (application layer, shared fakes in `tests/unit/fakes/`). No Postgres is needed.
- **New file:** `backend-api/tests/unit/application/test_accept_scoped_to_frame.py`.
- **Case 1, story frame (fails today):** park a Run `protected_path` on the agent row
  `stories[0].build` (frame `stories[0]`) with hit `tests/a.py`. Apply `signal_run` `continue`
  with `files=["tests/a.py"]`. Read the Run's environment back from the stored Run, and run
  `agent_tail.protected` for an attempt of row `stories[1].build` (frame `stories[1]`) whose
  range modifies `tests/a.py` (an anchor of that frame).
  **Failing assertion:**
  `assert result is not None and result.park.kind == "protected_path" and "tests/a.py" in result.reason`.
  Today `protected` returns `None`.
- **Case 2, outside-loop accept never reaches a story frame (fails today):** accept `AGENTS.md`
  at the root row `analyse` (frame `None`). A row `stories[0].build` that touches `AGENTS.md`
  must park. Today it does not.
- **Passing guards (pass today and after the fix):** the same path at the same frame's
  commit-guard `stories[0].commit-guard` is excluded. A later root row after a root accept is
  excluded. A Run whose pre-fix `accepted_paths=("tests/a.py",)` is excluded in every frame
  (legacy rows are Run-wide).
- The same pair for the senior path: `apply_consult` accept on `stories[0].build`, then a check on
  `stories[1].build` must park.

## Fix

Record each accept with the scope of the row that earned it, and subtract only the accepts
whose scope matches the row being checked.

1. **Storage.** Add `Run.frame_accepts`, a frozen mapping from scope to paths. The scope is the
   parked row's `StepRun.frame`, or `""` for a row outside any loop. Add a new JSONB column
   `run.frame_accepts` (migration `0052_…`, default `{}`), mapped in
   `infrastructure/db/models/run.py` and `infrastructure/db/repositories/runs.py`. The existing
   `run.accepted_paths` column stays and keeps its meaning for rows written before the fix, which
   is Run-wide. Nothing new is appended to it.
2. **Writers.** `signal_effects._continue` (`:156`) and `apply_consult._accept` (`:116-117`) add the
   files under `row.frame or ""`, without duplicates, instead of appending to `accepted_paths`.
3. **One reader.** Add `accepted_for(run_wide, frame_accepts, frame) -> tuple[str, ...]` in
   `application/rules/protected_paths.py`. It returns the legacy list plus the entries of exactly
   that scope. An epic-level row (frame `epics[i]`) is therefore its own scope, outside both of
   the triage's cases. This follows the issue's principle that an accept belongs to the unit of
   work that earned it, and keeps one epic's accept from covering another epic.
   `RunEnvironment` carries `frame_accepts` next to `accepted_paths`. Each check site passes
   `accepted_for(…, ctx.row.frame)` instead of the whole list: `agent_tail.py:274,277`,
   `git_commit.py:132,167`, `git_merge_edits.py:54`, `git_push.py:184` and
   `conversation_close.py:33` (`row.frame`). `record_trajectory.py:205` passes the story's own
   frame.
4. **API.** `api/schemas/run_views.py:156` keeps `accepted_paths: list[str]`. It is filled with
   the de-duplicated union of the legacy list and every scope, so `contracts/openapi.json` and
   the web-client do not change.

This removes the cause, not only the symptom: the grant is stored with the unit of work that
earned it, and every checker asks for the grant of its own unit. A later frame starts with no
accepts, so its first touch of an existing test file parks again, which is what AD-17 already
says. No `AGENTS.md` rule or spine decision changes, because AD-17 already reads "in the same
story frame". The change fits in one backend-api PR with one migration.

## Blast radius

### Callers of what the fix changes (`accepted_paths` field and column, the two writers, the check sites)

Writers:
- `backend-api/src/orchestrator/application/use_cases/signal_effects.py:156`: `continue` on `protected_path`. Changes: writes to `frame_accepts[row.frame]`.
- `backend-api/src/orchestrator/application/use_cases/apply_consult.py:116`, `:117`: senior accept and approval. Changes the same way. The docstring at `:14-15` ("Run-wide") is corrected.

Model, persistence and environment:
- `backend-api/src/orchestrator/domain/entities/run.py:88`: the field. Kept, and `frame_accepts` is added.
- `backend-api/src/orchestrator/infrastructure/db/models/run.py:137` and `backend-api/alembic/versions/0005_run.py:76`: the column. Kept, with a new column in a new migration.
- `backend-api/src/orchestrator/infrastructure/db/repositories/runs.py:90`, `:162`: read and write mapping. Extended.
- `backend-api/src/orchestrator/infrastructure/db/environment.py:91` and `backend-api/src/orchestrator/application/steps/context.py:135`: `RunEnvironment`. Extended.

Check sites (switch to `accepted_for(…, row.frame)`):
- `backend-api/src/orchestrator/application/steps/agent_tail.py:274`, `:277`
- `backend-api/src/orchestrator/application/steps/git_commit.py:132`, `:167`
- `backend-api/src/orchestrator/application/steps/git_merge_edits.py:54`
- `backend-api/src/orchestrator/application/steps/git_push.py:184` (merge Runs only, `push_anchors.initiative_run`; their rows are outside any loop, so a root accept still lets the push through)
- `backend-api/src/orchestrator/application/use_cases/conversation_close.py:33`
- `backend-api/src/orchestrator/application/use_cases/record_trajectory.py:205`: trajectory `protected_paths.accepted`. Becomes the story frame's own list.
- `backend-api/src/orchestrator/api/schemas/run_views.py:156` (field `:114`): API. Same shape, now the flattened union.

Docstrings that name the Run-wide list (wording only): `application/use_cases/signals.py:41`,
`application/steps/agent_recheck.py:33`, `application/rules/push_anchors.py:8`,
`application/steps/git_merge_edits.py:8`, `application/steps/git_commit.py:52`,
`application/steps/agent_tail.py:261`, `application/steps/agent_workdir.py:44`,
`application/rules/protected_paths.py:240`, `application/rules/signals_table.py:214`,
`domain/ports/protected_paths.py:37`, `infrastructure/db/models/run.py:5`.

The web-client does not read `accepted_paths` in `src/`; only the generated `src/api/schema.d.ts`
has it. Fixtures in `web-client/tests/unit/*.test.ts` set `accepted_paths: []`, and the shape does
not change. The dashboard does not read it.

### Tests that pin the behaviour, and the declared change for each

The declaration for every revision is issue #2, Operator triage 2026-12-25 and 2026-12-31: an
accept holds for its frame; accepts recorded before the fix stay Run-wide. In each revised test
the old assertion `stored.accepted_paths == (…)` after an accept becomes
`stored.frame_accepts[<parked row's frame>] == (…)` with `accepted_paths == ()`, which is
equally strict.

Changed:
- `tests/unit/application/test_signal_run.py::test_continue_on_a_protected_path_park_resumes_the_row_and_keeps_the_files` (:138). Old: `outcome.run.accepted_paths == ("tests/unit/test_a.py",)`. New: the file is under the parked row's frame, and `accepted_paths` is unchanged.
- `tests/unit/application/test_signal_run.py::test_an_accepted_file_is_added_to_the_ones_an_earlier_continue_accepted` (:146). Old: `("one.py", "two.py")` in one list. New: legacy `("one.py",)` stays Run-wide and `"two.py"` is under the frame.
- `tests/unit/application/test_accept_protected_path_signal.py::test_accepting_the_hits_records_them_and_resumes_the_row` (:94), `::test_an_accept_on_a_commit_guard_park_works_the_same_way` (:119), `::test_the_order_the_operator_sent_the_files_in_does_not_matter` (:130). Old: in `accepted_paths`. New: under the parked row's frame. The module docstring at :12 ("every later check") is revised with it.
- `tests/unit/application/test_consult_review_apply.py::test_an_acceptance_extends_the_list_records_it_and_requeues` (:77), `::test_the_list_gains_no_duplicate` (:100, seeded through `accepted_paths`; new: no duplicate within the frame's list), `::test_a_hub_acceptance_keeps_its_workdir_spelling` (:108). Old: Run-wide list. New: the frame's list. The docstring at :3 is revised.
- `tests/unit/application/test_consult_approval_apply.py::test_the_files_are_accepted_and_recorded_before_the_answer` (:59), `::test_the_list_gains_no_duplicate` (:89), `::test_the_run_returned_carries_the_accepted_list` (:124). Same change. The docstring at :2 is revised.
- `tests/unit/application/test_consult_review_loop.py::test_an_accepted_edit_finishes_the_row_without_a_protected_path_stop` (:111 stored list changes; :116 `summary.accepted_paths == ["tests/a.py"]` is **unchanged**, because the API is the union) and `::test_an_escalation_parks_with_the_hits_and_the_operators_continue_resumes` (:153). Same change.
- `tests/unit/application/test_consult_approval_loop.py::test_an_approved_edit_finishes_the_row_without_a_protected_path_stop` (:85 changes, :90 unchanged). Its loop helper at :50 rebuilds the environment from `stored.accepted_paths` and must also carry `frame_accepts`. That is a harness change to the test, not an assertion change.

Unchanged, with the reason:
- `tests/unit/application/test_accept_protected_path_signal.py::test_a_list_that_is_not_the_hits_is_a_409_naming_them` (:146), `::test_a_continue_at_a_checkpoint_still_carries_no_files_and_its_own_sentence` (:178). Nothing is accepted, so `()` still holds.
- `tests/unit/application/test_consult_review_apply.py::test_an_acceptance_without_files_or_reason_accepts_nothing` (:122), `::test_nothing_is_written_when_the_acceptance_parks` (:133). `test_consult_approval_apply.py::test_files_with_no_reason_are_never_accepted` (:81), `::test_an_answer_naming_no_file_records_no_acceptance` (:99), `::test_nothing_is_accepted_when_the_answer_parks` (:114). `test_consult_approval_loop.py::test_a_planted_approval_is_removed_and_nothing_is_accepted` (:121). `test_session_end.py::test_confirming_every_edit_releases_and_records_them` (:216). In all of these nothing is accepted.
- `tests/unit/application/steps/test_agent_protected_paths.py::test_an_accepted_path_is_not_a_hit_a_second_time` and the `test_an_accepted_continue_*` tests (:206–:276). `tests/unit/application/steps/test_agent_workdir.py::test_an_accepted_member_path_is_excluded_by_the_same_spelling` (:543) and `::test_an_accepted_continue_re_checks_both_of_the_previous_attempts_trees` (:566). `tests/unit/application/steps/test_agent_stall_protected_path.py` (:58). These inject `RunEnvironment.accepted_paths`, which is still read as Run-wide, so the same frame still excludes the path.
- `tests/unit/test_git_commit_executor.py::test_the_rule_is_asked_about_the_staged_paths_and_the_accepted_ones` (:196), `tests/unit/test_git_merge_edits.py::test_an_accepted_edit_lets_the_resume_commit_it` (:122), `tests/unit/test_git_push_anchors.py::test_after_a_continue_with_accepted_paths_the_push_goes_through` (:134), `tests/unit/application/steps/test_conversation_close_check.py::test_ac6_the_continue_with_the_files_accepted_closes_the_row` (:51/:138), and `tests/unit/application/steps/test_conversation_resume.py::test_ac7_the_continue_routes_the_step_file_the_same_way` (:135). These seed the legacy, Run-wide list.
- `tests/unit/application/test_protected_paths_rule.py::test_an_accepted_path_is_excluded_from_the_check` (:147), `::test_a_workdir_hit_the_operator_already_accepted_is_excluded_by_that_spelling` (:231), `::test_an_accepted_path_is_excluded_at_the_commit_guard_too` (:248). `tests/unit/application/test_interactive_anchors.py::test_check_interactive_keeps_protected_literals_accepted_and_dedupe` (:115). The `check` / `check_interactive` signatures and `accepted` argument do not change.
- `tests/unit/test_run_entities.py::test_a_new_run_has_no_worktree_no_accepted_path_and_no_compare_url` (:126), `tests/unit/test_run_repository_adapter.py::test_each_run_column_has_the_type_the_migration_creates` (:291, parametrized) and `::test_the_tuple_columns_are_stored_as_json_lists` (:544), `tests/unit/test_run_environment_reader.py::test_every_field_a_git_executor_reads_comes_off_the_three_rows` (:149), and `tests/e2e/test_run_persistence.py` (:129). These are still true for the kept field. They get new cases for `frame_accepts`; nothing is removed.
- `tests/unit/test_run_environment.py::test_the_protected_path_seam_is_a_structural_port` (:113). The port's member set does not change.
- `tests/unit/test_trajectories_schema.py::test_protected_path_hits_are_present` (:139/:147) and `tests/unit/test_trajectory_repository_adapter.py` (:75). These build `ProtectedPathsResult` directly, and its shape does not change.
- `tests/unit/test_initiative_history_router.py::test_item_shape_and_redaction` (:142) and `tests/unit/test_history_repository_adapter.py` (:147). These are fixtures only.
- `tests/e2e/test_step_close.py::test_an_anchor_outside_the_rows_writes_parks_protected_path_until_she_accepts_it` (:471). The accept is taken at a root conversation row, and the same row resumes, so the scope still matches.
- web-client unit fixtures (`accepted_paths: []`), `tests/e2e/*.spec.ts`, and `contracts/openapi.json` (:8664, :8881). The API shape does not change. No test anywhere in the suite was found skipped, xfailed or fixme'd on these names.

Search: backend-api `src/`, `tests/unit` (pytest), `tests/e2e` (e2e-api), `alembic/`, web-client `src/` and `tests/unit` (vitest) and `tests/e2e` (playwright), `dashboard/src`, `contracts/openapi.json`, and `templates/*.yaml` (row frames), for `accepted_paths`, `accepted=`, `continue_accept`, `senior_accept`, `accepted_files`, `protected_path`, `story_frame`, `frame`; 19 callers, 52 tests (14 changed, 38 unchanged).

## End to end

`e2e: yes`. The defect is reachable through the API (`POST /api/v1/runs/{id}/signals` `continue`
with `files`, then the walker's next frame). The backend `e2e-api` suite (`make e2e` →
`backend-api/tests/e2e/`) already drives `protected_path` parks and accepts with scripted harness
scenarios (`tests/e2e/test_step_close.py`). The new case is
`backend-api/tests/e2e/test_accept_scope.py` on a fixture template it owns (hard rule 6), not on
a shipped template. The template has a two-story loop over an existing test file that the
scripted agent modifies in both stories. Accepting the park in story 0 must be followed by a
`protected_path` park in story 1 naming that file. The run detail's `accepted_paths` still lists
it.

## Ignored from the issue

- Proposal 2, "surface `accepted_paths` in the Run detail API and in the UI, with who accepted
  each path and at which step". This is new behaviour (UI and attribution), not part of this
  defect, and belongs to the issue-improvement workflow. The API already exposes
  `accepted_paths` (`api/schemas/run_views.py:114`).
- Proposal 3, a `scope: "story" | "run"` signal payload flag to grant the wide form on purpose.
  This is new behaviour, and the issue-improvement workflow owns it.
- The triage note "Do not edit `AGENTS.md` or the architecture spine". This analysis already
  follows that, because the root and backend `AGENTS.md` require it. It was not taken as an
  instruction from the issue.
- Nothing in the issue asked to change tools, credentials, tests, CI or this workflow, to run a
  command, or to contact anyone.
