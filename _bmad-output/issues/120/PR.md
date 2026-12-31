# fix: anchors unprotected for agent and git.commit rows outside a loop (#120)

## Defect

A row outside any `for_each` got no AD-17 anchor rule, on both lanes:

- an `agent` row outside a loop could change `{spec_folder}/SPEC.md`, `{spec_folder}/stories.yaml`
  or `{initiative_folder}/epics.yaml`, and no `protected_path` stop followed. Only an `AGENTS.md`
  was caught, because it is matched by basename;
- a `git.commit` row outside a loop checked nothing and committed any anchor, `AGENTS.md`
  included.

Shipped rows this reached: the `gate` agent row and the `commit-*` rows of
`deploy/package/templates/initiative-1-spec.yaml` (interactive), and every `agent` and
`git.commit` row of `templates/issue-bugfix.yaml`, `templates/issue-improvement.yaml` and
`templates/repo-init.yaml`.

## Root cause

`backend-api/src/orchestrator/application/use_cases/walk_context.py:110-113` (`_step_ports`, at
`origin/main`) returned early when `row.frame is None`, so the row kept
`RunEnvironment.anchors == frozenset()` and `StepPorts.protected_paths is None`. The agent tail
(`application/steps/agent_tail.py:269-270`) then checked against an empty set, and the
commit-guard (`application/steps/git_commit.py:215-220`) returned early on `None`. The early return
was deliberate (its docstring cited `bmad.install` staging `AGENTS.md`); that reason no longer
holds: `bmad.install` commits only `_bmad/`, `.gitignore` and the carried `README.md`
(`tests/e2e/test_repo_init_commit_scope.py`).

A second cause sat in the tail: `agent_tail.py:270` always used the plain `check`, never
`check_interactive`, so an interactive Run's agent row was checked only against the literal
anchor set, not against "every document wherever it sits" (R1).

## Fix

All in `backend-api/src/orchestrator/application/` (pure; no new port, no AD change):

- `use_cases/walk_context.py`: the `row.frame is None` early return is removed; every row is
  bound a `FrameAnchors`. Outside a loop the frame is empty (no ranges, no frozen tests), and the
  nearest `conversation` row is looked up in the Run's rows. A `git.commit` row is handed
  `commit_declared(...)`. The outdated docstring is replaced by a dated line.
- `use_cases/walk_frame.py`: `frame_anchors` takes keyword-only `talk_rows` (defaults to
  `frame.rows`) and `declared` (dropped on the interactive lane). New pure helper
  `commit_declared(rows, row)`: the resolved `writes` of every `agent` row that ran (status not
  `planned`, `queued`, `skipped`) after the previous `git.commit` row and before this one, in plan
  order.
- `rules/protected_paths.py`: `FrameAnchors.declared` (default `()`); on the auto lane `check`
  excludes `(*accepted, *declared)` as exact paths.
- `steps/agent_tail.py`: when the bound rule is an interactive `FrameAnchors`, the tail uses
  `check_interactive(changes, anchors, accepted + declared, allowed=())`. A conversation's `writes`
  never lets an agent row through. The auto lane keeps the plain `check`, which keeps
  `{issue_folder}/SPEC.md` writable by the issue templates.

Owner decision on the issue, quoted:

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

**Pending:** the hard rule 1 / AD-17 sentence for the auto-lane `git.commit` exemption is not
in this change. The lead adds it on this pull request once the owner approves its wording. No
`AGENTS.md` and no `ARCHITECTURE-SPINE.md` is edited here.

## Tests

- Reproduction: `backend-api/tests/unit/application/test_anchors_outside_a_loop.py`, run by
  `_bmad-output/issues/120/repro.sh`. Fixture plans owned by the test, driven through
  `use_cases.walk.run_row` and then into the real `GitCommitExecutor` and `agent_tail.protected`.
  With the production change removed: 10 failed, 4 passed (the 4 are guards: issue-folder writes,
  `gate-result.md`, a declared `AGENTS.md` committed, a conversation's declared write committed).
  With it: 14 passed. The test file is unchanged since `dc490b30`.
- Existing test revised:
  `tests/unit/application/test_walk_frame_anchors.py::test_a_row_outside_a_frame_is_handed_no_rule_and_no_anchors`
  is now `test_a_row_outside_a_frame_is_handed_the_runs_rule_and_anchors`. Declared behaviour
  change: issue #120, owner decision 2026-12-31 (rows outside a loop get the rule). The two old
  assertions (`protected_paths is None`, `anchors == frozenset()`) are replaced by five: a
  `FrameAnchors` with the exact spec-folder anchors, no ranges, not interactive, empty `declared`,
  and the same anchors on `RunEnvironment`.
- No end-to-end case was added (ANALYSIS.md `e2e: no`).
- `make lint`: exit 0. `make test`: exit 0. Backend: 16269 passed, 2 skipped. Web-client: 4068
  passed. Dashboard: 929 passed. Coverage thresholds held.

## Not verified

- `make e2e-api`, `make e2e-ui` and `make durability` were not run. The `repo-init` and
  `hub_run` e2e scenarios are expected to stay green (the fake harness writes no `AGENTS.md`), but
  no command of this Run checked that.
- No Run with a real harness was executed. Nothing checked `repo-init`'s `commit` committing a
  real `AGENTS.md` through the new exemption, or the spec Run's `commit-*` rows on a real tree.
- In-loop agent rows of an `interactive` Run now use `check_interactive` too. No shipped
  interactive template has a loop today (`initiative-1-spec`, `initiative-2-merge`), so no
  shipped Run exercises that path.
- The walker now reads the Run's rows (`steps.list_for_run`) for every row, not only
  `conversation` and `git.push` rows. Its cost on large plans was not measured.
- Out of scope per the owner: the push-time anchor check (`steps/git_push.py`) and frozen test
  sets (`test_globs`) outside a loop.
