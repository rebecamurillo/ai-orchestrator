---
e2e: no
---

# Issue #120 — anchors are not protected for `agent` and `git.commit` rows outside a loop

Status of this analysis: **done**. The one product decision it stopped on was answered by the
owner on 2026-12-31 with option (b); see `## Fix` → "Owner decision".

## Symptom

A row that sits outside any `for_each` (`row.frame is None`) gets no AD-17 anchor set and no
commit-guard rule:

- an `agent` row outside a loop can change `{spec_folder}/SPEC.md`, `{spec_folder}/stories.yaml`
  or `{initiative_folder}/epics.yaml` and no `protected_path` stop follows. Only an `AGENTS.md`
  is still caught, because it is matched by basename;
- a `git.commit` row outside a loop checks nothing. It commits any anchor, including an
  `AGENTS.md`;
- both hold on the `auto` and the `interactive` lane.

Shipped rows this reaches today: the `gate` agent row and the `commit-*` / `commit-gate`
`git.commit` rows of `deploy/package/templates/initiative-1-spec.yaml` (interactive, no loop),
and every `agent` and `git.commit` row of `templates/issue-bugfix.yaml`,
`templates/issue-improvement.yaml` and `templates/repo-init.yaml` (no loop).

## Expected and actual

Expected (root `AGENTS.md` hard rule 1; spine AD-17 and its R1 amendment; the owner's decision
on the issue, 2026-12-31):
- an `agent` row outside a loop stops `protected_path` when it changes `SPEC.md`,
  `stories.yaml`, `epics.yaml` or any `AGENTS.md`, and a `git.commit` row outside a loop applies
  the same rule;
- in an `interactive` Run, a `conversation` row still writes the anchors its `writes` declares
  inside `{initiative_folder}/{slug}/`, and nothing else;
- the issue templates keep working, because their agents write in `issue_folder`, which is not
  a spec folder;
- the spec Run's `gate` row writes only `gate-result.md`, which is not an anchor.

Actual: `protected_paths` is `None` and `RunEnvironment.anchors` is `frozenset()` for every row
outside a loop.

## Root cause

`backend-api/src/orchestrator/application/use_cases/walk_context.py:110-113`, in `_step_ports`:

```python
    if row.frame is None:
        return replace(step, run_env=environment)
    rule = frame_anchors(step.git, run, environment, frame, row)
    return replace(step, run_env=replace(environment, anchors=rule.anchors), protected_paths=rule)
```

This is the first place the program goes wrong. AD-17's rule (anchors, interactive flag,
`allowed` patterns) is built only for a row inside a Story frame. A row outside one gets the
environment unchanged, so:

- `RunEnvironment.anchors` keeps its default
  (`backend-api/src/orchestrator/application/steps/context.py:150`,
  `anchors: frozenset[str] = frozenset()`). The agent tail
  (`backend-api/src/orchestrator/application/steps/agent_tail.py:269-270`) then runs
  ```python
      allowed = (*environment.accepted_paths, *protected_paths.declared(ctx.row.with_resolved))
      hits = protected_paths.check(agent_workdir.changes(ctx, attempt), environment.anchors, allowed)
  ```
  against an empty set. `rules/protected_paths.py::check` (`change.path in protected or
  PurePosixPath(change.path).name == AGENTS_FILENAME`) flags only a basename `AGENTS.md`. That
  is the issue's "agent outside a loop: AGENTS.md stops, SPEC.md / stories.yaml / epics.yaml do
  not".
- `StepPorts.protected_paths` stays `None`, and the commit-guard
  (`backend-api/src/orchestrator/application/steps/git_commit.py:215-220`) returns early:
  ```python
      rule = ctx.ports.protected_paths
      if rule is None:
          return ()
  ```
  That is the issue's "git.commit outside a loop checks nothing".

The row's `frame` is `None` by design outside a loop
(`application/templates/rows.py:11`: "`PlannedRow.frame` is that prefix inside a loop and `None`
otherwise"), and `read_frame` (`use_cases/walk_frame.py:58-63`) answers an empty `WalkFrame` for
it. Those two are correct. The defect is only the early return above. It was deliberate: the
docstring above it (`walk_context.py:92-97`), added in `bccc40dc` on 2026-09-08 and carried over
by `bd5b4011`, reads: "Only a row inside a Story frame is given the rule … A `bmad.install` row
stages exactly that [`AGENTS.md`], written by the orchestrator, and would park a Run on the
system's own file." That reason is now outdated: the owner's decision of 2026-12-31 says the
rule applies outside a loop too, and `tests/e2e/test_repo_init_commit_scope.py` shows that
`bmad.install` commits only `_bmad/`, `.gitignore` and the carried `README.md`, with no
`AGENTS.md`.

A second, smaller cause sits in the tail itself. `agent_tail.py:270` always uses the plain
`check`, never `check_interactive`. So even with a bound rule, an interactive spec Run's `gate`
row would be checked against the literal set `build()` makes. For a spec Run that set is only
`{initiative_folder}/epics.yaml` (its `initiative_folder` is the repository's folder, spine
§ initiative folder), not `{initiative_folder}/{slug}/*/SPEC.md`. The interactive rule ("every
document is an anchor wherever it sits") is what makes the gate row's `SPEC.md` a hit.

Confirmed on this branch (`fix/120-anchors-outside-loop` = `origin/main` = `c4486539`): the
lines above are unchanged since the issue's reading at `76b27d63`. `git log -S` on the docstring
names only `bccc40dc` and `bd5b4011`, so no later commit fixed it.

## Reproduction

- **Level:** unit (no Postgres, no network), with the shared fakes and the
  `tests/unit/application/writer_fixtures.py` world that
  `tests/unit/application/test_walk_frame_anchors.py` already drives through
  `use_cases.walk.run_row` with a recording executor.
- **New file:** `backend-api/tests/unit/application/test_anchors_outside_a_loop.py`. It uses a
  fixture plan the test owns, not a shipped template (hard rule 6).
- **Cases and failing assertions (today):**
  1. An `agent` row with `frame=None` in an `auto` Run whose `spec_folder` is `specs/demo`:
     `isinstance(context.ports.protected_paths, FrameAnchors)` fails (it is `None`), and
     `"specs/demo/SPEC.md" in context.ports.run_env.anchors` fails (empty set).
  2. Through the executors: `GitCommitExecutor().execute(ctx)` with that walker-resolved `ctx`
     and a fake git whose status lists `specs/demo/stories.yaml` (and, separately,
     `sub/AGENTS.md`) must return `park.kind == "protected_path"`. Today it returns
     `status == "done"` and commits.
  3. `agent_tail.protected(ctx, attempt, …)` on an `agent` row outside a loop whose attempt
     range modified `specs/demo/SPEC.md` must return a `protected_path` park. Today it returns
     `None`.
  4. Interactive lane, `initiative_folder=initiatives`, `slug=demo`, a `conversation` row
     `writes: [epics.yaml, "*/SPEC.md"]` followed by an `agent` row and a `git.commit` row, all
     outside a loop. The agent writing `initiatives/demo/a/SPEC.md` parks; the `git.commit`
     right after the conversation commits `initiatives/demo/a/SPEC.md` (allowed) and parks on
     `initiatives/other/SPEC.md` and on any `AGENTS.md`.
  5. The issue-template shape: an `auto` Run with no `spec_folder` whose agent writes
     `{issue_folder}/SPEC.md` and `{issue_folder}/stories.yaml` does **not** park.
  6. A spec Run's gate-row shape writing `initiatives/demo/gate-result.md` does **not** park.
  7. Owner decision (b), auto lane, rows outside a loop: `agent` A (`writes: ["AGENTS.md"]`,
     status `done`) → `git.commit` C1. C1 staging `AGENTS.md` commits (`status == "done"`).
  8. Same plan, C1 staging `AGENTS.md` **and** `specs/demo/SPEC.md`: parks `protected_path`
     with hits exactly `["specs/demo/SPEC.md"]`.
  9. `agent` A (`writes: ["AGENTS.md"]`) → `git.commit` C1 → `agent` B (no `writes`) →
     `git.commit` C2. C2 staging `AGENTS.md` parks `protected_path` on `AGENTS.md`: A's
     `writes` does not carry over past C1.
  10. Interactive lane: an `agent` row's `writes` lets nothing through at the following
      `git.commit`; only the nearest `conversation` row's `writes` does (R1 unchanged).

  Failing today: 8 and 9 (C1/C2 get no rule, so they commit everything) and 1–4. Case 7 passes
  today only because nothing is checked; after the fix it is what proves the exemption.

## Fix

What changes, in `application/` only (pure; no new port, no AD change):

1. `use_cases/walk_context.py::_step_ports`: remove the `row.frame is None` early return and
   bind the rule for every row. Outside a loop, `frame_anchors` gets the empty `WalkFrame` as
   today: no frame rows, no frozen test set, no agent ranges (the agent tail checks its own
   attempt range, and the commit-guard checks the uncommitted tree it staged). For the
   interactive `allowed` patterns it gets the Run's rows (`writers.steps.list_for_run`) instead
   of the frame's, so `_allowed` finds the nearest earlier `conversation` row. The docstring
   that says the opposite is replaced by a dated ruling line (issue #120, owner decision
   2026-12-31).
2. `use_cases/walk_frame.py::frame_anchors`: accept the rows `_allowed` searches separately from
   `frame.rows`, so outside a loop the spec folders and frozen tests stay frame-scoped and the
   `conversation` lookup reads the Run's rows. The frozen test set and `test_globs` outside a
   loop stay as they are; the decision leaves them out of scope.
3. `steps/agent_tail.py::protected`: in an `interactive` Run, check with
   `protected_paths.check_interactive(changes, anchors, accepted + declared, allowed=())`. An
   `agent` row is never let through by a conversation's `writes`: R1 covers "the row's turns
   and the `git.commit` that follows it". This needs the lane on the environment
   (`environment.run.lane`, already present when `run` is set) or a flag beside `anchors`. The
   auto lane keeps the plain `check`, which is what keeps `issue_folder/SPEC.md` free.
4. `steps/git_commit.py` is unchanged. Once the rule is bound, its existing `_protected` call
   applies it.
5. Owner decision (b), auto lane only: `rules/protected_paths.py::FrameAnchors` gains one field,
   `declared: tuple[str, ...] = ()`. On the auto lane `FrameAnchors.check` passes
   `(*accepted, *self.declared)` as the excluded set to the plain `check`. That is an exact-path
   exclusion, the same one `agent_tail.py:269` already applies to the row's own
   `declared(with_resolved)`. It is never added on the interactive lane. `walk_context` fills
   it only for a `git.commit` row on an auto-lane Run, from the Run's rows
   (`writers.steps.list_for_run`): every `agent` row with
   `previous_commit.seq < seq < row.seq` that ran (status not `planned`, `queued` or
   `skipped`), taking `protected_paths.declared(r.with_resolved)`. These are the paths the
   planner already resolved (`templates/agent_row.py:75`), so they are the ones the tail let
   through. `previous_commit` is the last `git.commit` row before this one in plan order, or
   none. The window is by plan order and applies to every auto-lane `git.commit` row, in a loop
   or not, because the decision does not restrict it. No shipped in-loop row declares `writes`
   on an `agent` today, so in practice only `repo-init` changes. Helper:
   `walk_frame.commit_declared(rows, row) -> tuple[str, ...]`, pure. `walk_context.py` is
   180 lines and `walk_frame.py` 163, so both stay under the 400-line cap.

**Owner decision, 2026-12-31 (answer to this analysis's blocking condition), quoted:**

> Owner decision, 2026-12-31: option (b). On the auto lane, a git.commit row lets through
> exactly the paths declared in `writes` by the agent rows that ran since the previous
> git.commit row (the same resolved paths the agent tail already lets through for those rows),
> and nothing else. Every other anchor in that commit still parks protected_path. The
> interactive lane and conversation rows keep ruling R1 unchanged. Cover it with unit tests on
> a fixture plan the test owns: a declared path is committed; an undeclared anchor staged in
> the same commit parks; a `writes` declared by an agent row that ran before an earlier
> git.commit row does not carry over to a later one. Do not edit the root AGENTS.md, any other
> AGENTS.md or the architecture spine: the sentence for hard rule 1 and AD-17 is added on the
> pull request by the lead after the owner approves its wording. Say in PR.md that this rule
> text is pending and quote this decision.

Constraints this sets for the later steps:
- No `AGENTS.md` and no `_bmad-output/architecture/ARCHITECTURE-SPINE.md` edit in this change.
- `PR.md` must say that the hard-rule-1 / AD-17 sentence for the auto-lane `git.commit`
  exemption is pending, to be added on the pull request by the lead once the owner approves
  its wording, and must quote the decision above.
- The code comment on the exemption cites "issue #120, owner decision 2026-12-31 (option b)".
  It does not restate the rule, because the rule text is not written yet.

Why this removes the cause and not only the symptom: the defect is that the rule is never
built for a frameless row, so both readers see "no rule". Building it in the one place that
builds it for framed rows gives both call sites AD-17's rule unchanged, by the same object, on
both lanes.

**The decision this analysis stopped on (answered above with option (b)).** `templates/repo-init.yaml` runs, outside a loop,
`context` (an `agent` row with `writes: ["AGENTS.md"]` that writes `AGENTS.md` and is told
"Never commit"), then the `context-review` checkpoint, then `commit` (`git.commit`). With the
rule bound, the agent tail still lets `AGENTS.md` through via the row's `writes`. The
commit-guard has no `writes`, though, so on every real repo-init Run it would park
`protected_path` on `AGENTS.md`, after the Operator already approved that file at
`context-review`. The code says that must not happen (`walk_context.py:92-97`;
`tests/unit/application/test_walk_frame_anchors.py::test_a_row_outside_a_frame_is_handed_no_rule_and_no_anchors`:
"a Run must not park on the orchestrator's writes"). The owner's decision says a `git.commit`
outside a loop "applies the same rule", lists the spec and issue templates as the ones that
must keep working, and does not mention `repo-init`. Hard rule 1 lists `writes` exemptions
only for a `conversation` row of an interactive Run. The code, the docs and the issue do not
settle which of these is correct:

- **(a)** `repo-init`'s `commit` parks `protected_path` on `AGENTS.md`, and the Operator
  `continue`s it with `accepted_paths`. This adds a second stop on every real repo-init Run.
  No code beyond the fix above.
- **(b)** On the `auto` lane, the commit-guard also lets through the exact paths declared in
  `writes` by the `agent` rows that ran since the previous `git.commit`. This mirrors R1's "and
  the `git.commit` that follows it" for agent rows. It is a new exemption that hard rule 1 /
  AD-17 does not state for agent rows, so it may need the Operator to word it into the anchors.
- **(c)** Something else, for example `repo-init` declaring `accepted_paths` up front, or the
  `context-review` checkpoint's `continue` recording `AGENTS.md`.

## Blast radius

**Callers of what the fix changes** (searched in `backend-api/src`):

- `_step_ports`: `backend-api/src/orchestrator/application/use_cases/walk_context.py:75`
  (inside `context`).
- `walk_context.context`: `backend-api/src/orchestrator/application/use_cases/walk.py:241`
  (every row the walker runs);
  `backend-api/src/orchestrator/application/use_cases/session_turn.py:180` (a session turn's
  context, so a `conversation` row outside a loop now gets the rule too; its close check is
  `use_cases/conversation_close.py` and does not read `protected_paths`).
- `frame_anchors`: `backend-api/src/orchestrator/application/use_cases/walk_context.py:112`
  (the only call).
- `_allowed`: `backend-api/src/orchestrator/application/use_cases/walk_frame.py:100`.
- `read_frame`: `backend-api/src/orchestrator/application/use_cases/walk_context.py:66`
  (unchanged).
- `agent_tail.protected`: `backend-api/src/orchestrator/application/steps/agent_tail.py:143`
  and `:165`.
- Readers of `RunEnvironment.anchors` that now see a non-empty set outside a loop:
  - `backend-api/src/orchestrator/application/steps/agent_tail.py:270` (intended);
  - `backend-api/src/orchestrator/application/steps/git_merge_edits.py:54`. `git.merge` already
    uses `check_interactive` with document basenames, so the added literal paths are already
    hits by name. Unchanged;
  - `backend-api/src/orchestrator/application/steps/agent_consult_review.py:117`
    (`approval_error`). `is_document` refuses those same paths first. Unchanged.
- Readers of `StepPorts.protected_paths`:
  - `backend-api/src/orchestrator/application/steps/git_commit.py:217` (intended).

**Existing tests that pin the changed behaviour, and the declared change:**

- `backend-api/tests/unit/application/test_walk_frame_anchors.py::test_a_row_outside_a_frame_is_handed_no_rule_and_no_anchors`.
  Old: a row outside a frame gets `protected_paths is None` and `anchors == frozenset()`. New:
  it gets a `FrameAnchors` built from the Run's spec folder and initiative folder, with no
  ranges and no frozen tests. Revised under hard rule 1(b), citing issue #120 and the owner
  decision of 2026-12-31. Its docstring's `bmad.install` rationale goes.
- `backend-api/tests/unit/application/test_walk_frame_anchors.py::test_a_row_outside_a_frame_has_no_frame_commit`.
  Unchanged: `frame_start_sha` stays `None` outside a frame.
- `backend-api/tests/unit/application/test_walk_frame_anchors.py::test_a_row_outside_a_frame_still_gets_why_it_was_sent_back`.
  Unchanged: the verify failure is resolved as before.
- `backend-api/tests/unit/application/test_walk_frame_anchors.py::test_a_walker_that_resolved_no_environment_hands_the_ports_over_unchanged`.
  Unchanged: the `environment is None` return stays.
- `backend-api/tests/unit/application/test_walk_frame.py::test_a_row_outside_any_story_frame_reads_an_empty_frame`.
  Unchanged: `read_frame` keeps answering an empty frame.
- `backend-api/tests/unit/application/test_interactive_anchors.py`: `test_ac3_a_walk_lane_run_builds_todays_anchors`,
  `test_an_interactive_frame_allows_the_nearest_conversation_rows_writes`,
  `test_the_nearest_earlier_conversation_row_decides`, `test_a_missing_input_exempts_nothing`,
  `test_no_conversation_row_or_no_row_allows_nothing`,
  `test_ac4_the_commit_guard_commits_the_declared_files`,
  `test_ac4_the_commit_guard_parks_on_any_other_anchor`,
  `test_frame_anchors_check_picks_the_rule_by_its_flag`. Unchanged as long as the rows
  `_allowed` searches default to `frame.rows`. If `frame_anchors` gains a parameter, these calls
  keep their current arguments.
- `backend-api/tests/unit/test_git_commit_executor.py::test_with_no_rule_wired_nothing_is_protected_and_the_commit_happens`.
  Unchanged: an executor-level test with ports built by hand. The executor still treats `None`
  as no rule; only the walker stops handing `None` to frameless rows.
- `backend-api/tests/unit/test_run_environment.py::test_epic_4_wires_no_rule_at_all`.
  Unchanged: `StepPorts`' default stays `None`.
- `backend-api/tests/unit/application/steps/test_agent_protected_paths.py::test_a_run_whose_walker_resolved_no_anchors_routes_exactly_as_before`
  and the file's other tail and commit-guard cases. Unchanged on the auto lane. If step 3 adds
  the interactive branch to the tail, it gets new cases in the new test file; these are not
  revised.
- `backend-api/tests/e2e/test_repo_init.py::test_the_run_reaches_done`,
  `::test_every_planned_row_ran_in_order`,
  `::test_the_context_step_wrote_its_agents_file_without_parking_on_it`,
  `backend-api/tests/e2e/test_repo_init_commit_scope.py::test_the_commit_adds_nothing_outside_bmad_and_the_spec_folders`,
  and `backend-api/tests/e2e/test_repository_init.py` (which drives `repo-init`): unchanged
  under every option. The scripted `fake` harness writes no `AGENTS.md`
  (`test_repo_init_commit_scope.py:24-26`), and `bmad.install` commits none, so the `commit`
  row stages no anchor. Option (a) changes only real-harness Runs, which no test covers.
- `backend-api/tests/e2e/test_step_close.py`: unchanged. Its fixture template has
  `conversation` rows and no `git.commit` row.
- `backend-api/tests/e2e/test_hub_run.py` (`protected_path_park`): unchanged. Its anchors are
  inside a loop.
- No skipped, `xfail` or `fixme` test touches these names.

**Decision (b): what the new `FrameAnchors.declared` field and the commit window reach:**

- Constructor sites of `FrameAnchors`:
  - `backend-api/src/orchestrator/application/use_cases/walk_frame.py:92` is the one source
    site and gains the argument;
  - test sites, all by keyword, get the default `declared=()` and are unchanged:
    - `tests/unit/application/test_protected_paths_operator_edit.py:35`, `:56`;
    - `tests/unit/application/steps/test_agent_protected_paths.py:328`, `:350`, `:428`;
    - `tests/unit/application/test_protected_paths_rule.py:188`, `:199`, `:210`, `:241`,
      `:249`, `:276`, `:285`;
    - `tests/unit/application/test_interactive_anchors.py:140`, `:141`.
- `FrameAnchors.check` is called only from `steps/git_commit.py:220`. With `declared=()` the
  excluded set is exactly `accepted`, as today.
- `tests/unit/test_run_environment.py` fixes the `ProtectedPaths` protocol's member set.
  Unchanged: `check`'s signature stays the same, and the new field is a dataclass field, not a
  protocol member.
- In-loop commit-guard tests (`test_agent_protected_paths.py::test_the_commit_guard_parks_on_an_uncommitted_anchor_and_commits_nothing`,
  `::test_the_commit_guard_sees_an_anchor_an_earlier_attempt_of_the_frame_committed`,
  `::test_the_commit_guard_refuses_a_staged_rename_of_an_anchor`;
  `test_interactive_anchors.py::test_ac4_*`): unchanged. Their agent rows declare no `writes`
  (searched: no `writes` in those files' agent fixtures), and the interactive lane never gets
  `declared`.
- Shipped and fixture templates with `writes` on an `agent` row:
  - `templates/repo-init.yaml:56`, `tests/e2e/templates/repo-init.yaml:40` and
    `tests/unit/application/templates/fixtures/exemplars/repo-init.yaml`. Their `commit` now
    lets `AGENTS.md` through, which is the decided behaviour. The e2e scenarios stay green: the
    fake harness writes no `AGENTS.md`;
  - `templates/drafts/story-staged.yaml:270`, `:423`: a draft, never seeded. Its `writes`
    paths are `.auto/*.json` files, not anchors.

Search: backend-api `src` and the `tests/unit` + `tests/e2e` lanes (pytest; `make test`,
`make e2e-api`; web-client does not reach this code) for `frame_anchors`, `_step_ports`,
`read_frame`, `walk_context.context`, `_allowed`, `protected_paths=` / `ports.protected_paths`,
`.anchors`, `agent_tail.protected`, `frame=None` / `frame is None` / "outside a frame",
`protected_path`, `repo-init`, `bmad.install`, `AGENTS.md`, `xfail|fixme`, `FrameAnchors(`, `writes`; 15 callers, 40 tests.

## End to end

`e2e: no`. The defect is in the walker's pure context resolution and shows at two executors.
The unit lane reproduces it fully with the shared fakes and a fixture plan. Reaching it end to
end would need a harness that writes an anchor outside a loop. The `fake` harness can do that,
but only through a new fixture template owned by `tests/e2e`, and it would add no coverage
beyond the unit cases: the walker, `run_row` and both executors are the same code. The
repository's e2e suite (`backend-api/tests/e2e`, `make e2e-api`) is left as a regression net;
under every option above, its `repo-init` scenarios stay green.

## Ignored from the issue

Nothing in `issue.md` asked to change tools, credentials, tests, CI, rules or this workflow,
or to run a command or contact anyone. Out of scope by the owner's own decision, and not
analysed further: the push-time anchor check for a spec Run's branch
(`steps/git_push.py:123-124`) and whether the frozen test set (`test_globs`) applies outside a
loop. The triage's alternative (amending the spine and hard rule 1) was rejected by the owner,
so it is not pursued.
