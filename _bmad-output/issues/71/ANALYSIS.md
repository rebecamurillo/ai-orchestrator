---
e2e: yes
---

# Issue #71 — senior approval of an existing test outside the frozen set is refused

## Symptom

At a `blocked` stop, the consult senior answers with `approved_files` naming an existing test
file the story requires revising. If that file is not in the frame's frozen set
(`run_env.anchors`), the consult fails closed: the row parks `blocked` with reason
`<question> · consult failed: approved file is not a frozen test file: <path>`, and a person
has to unblock a story the senior had already judged. It happens every time when the
repository's registration has no `test_globs`, because the frozen set then holds no test files
at all (seen 2026-12-31 in the Run that fixed #97).

## Expected and actual

Expected, per hard rule 1 ("A consult senior may approve named existing test files at a
`blocked` stop …") and the Operator's decision of 2027-01-01 on the issue (option 1, rule 1
and AD-17 unchanged):

- an approval naming an **existing** file **inside the Run's working directory** that is
  **outside the frozen set** is accepted. Nothing is exempted for it (such a file never causes
  a `protected_path` stop), and the senior's answer reaches the agent exactly as it does for a
  frozen file (`senior_accept` record, `senior_answer` delivered by session);
- still refused: a path outside the working directory, and a file that does not exist;
- still refused, unchanged: anchors and spine documents (`SPEC.md`, `stories.yaml`,
  `epics.yaml`, any `AGENTS.md`, the architecture spine).

Actual: every approved path not in `anchors` is refused with `NOT_FROZEN`, whether or not it
exists, so the senior can only ever approve frozen files.

## Root cause

`backend-api/src/orchestrator/application/steps/agent_consult_review.py:115-125`:

```python
def approval_error(ctx: StepContext, files: Sequence[str]) -> str | None:
    """Why `files` cannot be approved, naming the first bad path, or `None`."""
    anchors = require_env(ctx).anchors
    workdir = agent_workdir.declared(ctx)
    for path in files:
        if is_document(path):
            return IS_ANCHOR.format(path=path)
        outside = bool(workdir) and not path.startswith(f"{workdir}/")
        if outside or path not in anchors:
            return NOT_FROZEN.format(path=path)
    return None
```

The first wrong line is **`agent_consult_review.py:123`**, `if outside or path not in anchors:`.
It treats "not in the frozen set" as a refusal reason. Hard rule 1 requires a *named existing
test file*; membership of the frozen set is stricter than that. `anchors` is the frame's
frozen set plus the spec folders' `SPEC.md`/`stories.yaml` and `epics.yaml`
(`application/rules/protected_paths.py:69-90`). Its test part is only the files matching the
repository's `test_globs` at the frame's first attempt, so it is empty when `test_globs` is
blank. `answered` (`agent_consult_review.py:99-101`) returns the refusal string;
`agent_consult.py:304-306` turns it into `_parked(ctx, stop, FAILED, reviewed, …)`, which is the
`consult failed: approved file is not a frozen test file: <path>` park in the report. The module
docstring (`agent_consult_review.py:13-16`) and the senior's skill
(`ia-agents-skills/senior-consult/SKILL.md:115`, "A file that is not a frozen test … fails the
whole consult") describe the same stricter rule.

The same line is also the *only* place the function refuses a missing file. A missing file is
never in `anchors`, so the existence refusal the Operator keeps comes only as a side effect of
the frozen-set check. Once that check goes, existence has to be checked explicitly.

Confirmed on this branch (HEAD `808ec9a30`, origin/main): the code above is present unchanged.
No commit since the issue was filed touched `approval_error` (`git log -L115,125` shows no fix).

## Reproduction

- **Level:** unit (application), through `AgentExecutor().execute(ctx)` on a consult attempt,
  the same harness `test_consult_approval_run.py` uses (`consult_fixtures.a_consult_world`,
  `FakeWorkspace`, `FakeHarness`). It needs no Postgres or network, and the defect is in pure
  application code.
- **New file:** `backend-api/tests/unit/application/test_consult_approval_unfrozen.py`
  (issue #71, Operator decision 2027-01-01).
- **Cases:**
  1. Anchors `{"tests/a.py"}`, `world.workspace.write("tests/old.py", "…")` before `run`, and
     a decision `approved_files: [tests/old.py]` with `reason: story AC 3`.
     **Failing assertion today:** `assert result.park is None` and
     `assert result.consult.outcome == "answer"` and
     `assert result.consult.approved_files == ("tests/old.py",)`. Today the result is
     `status == "blocked"`, with reason
     `"… · consult failed: approved file is not a frozen test file: tests/old.py"`.
  2. The #97 shape: empty frozen set (`anchors=frozenset()`), existing `tests/old.py` approved
     → accepted (fails today for the same reason).
  3. A mix of a frozen file and an existing unfrozen one, `[tests/a.py, tests/old.py]` → both
     carried, in order.
  4. Still refused: a missing `tests/new.py` → `approved file does not exist: tests/new.py`;
     a hub row (`workdir: repos/member`) approving `tests/a.py` → outside the working
     directory; `../x/tests/a.py` and an absolute path → outside; a directory (`tests`) →
     does not exist as a file; `_bmad-output/architecture/ARCHITECTURE-SPINE.md` that exists →
     refused as an anchor; `SPEC.md`/`AGENTS.md` → `approved file is an anchor` (as today).
  5. Downstream (`test_consult_approval_apply.py` style, `apply_consult`): an answer carrying
     an unfrozen file writes the `senior_accept` record and the `senior_answer` exactly as
     for a frozen one.

## Fix

In `backend-api/src/orchestrator/application/steps/agent_consult_review.py`, `approval_error`
only (pure application code, through the existing `Workspace` port, no new port):

1. Keep `is_document(path)` → `IS_ANCHOR`. Also refuse the architecture spine with
   `IS_ANCHOR`, by its basename `ARCHITECTURE-SPINE.md` (a constant local to this module). Do
   **not** add it to `protected_paths.DOCUMENTS`, which would change `protected_path` stops
   and `push_anchors`. The spine is refused today only because it is never frozen, and the
   decision says that refusal stays.
2. Working directory: on a `workdir` row, a path not under `{workdir}/` is refused. On every
   row, an absolute path or a `..` segment is refused (the `Workspace` port raises
   `WorkspaceError` for both, so catch it and refuse). New message
   `OUTSIDE = "approved file is outside the working directory: {path}"`.
3. `path in anchors` (frozen): accepted as today, with no further check. A frozen file existed
   at the frame's first attempt by construction.
4. Otherwise (not frozen): accepted only if it is an existing regular file in the Run
   worktree. Check it with `require_workspace(ctx, str(require_cwd(ctx)))`. Paths use the
   run-worktree spelling (`{workdir}/…`), so the root is the worktree, not `agent_workdir.tree`.
   Use `read_lenient(path) is not None` and treat `WorkspaceError` (a directory, say) as
   missing. Don't use `exists`, which is also true for a directory. New message
   `MISSING = "approved file does not exist: {path}"`.
5. Remove `NOT_FROZEN` (no other reference in `src/`). Update the module docstring
   (lines 13-16) and `ia-agents-skills/senior-consult/SKILL.md:115-116` to say that an
   existing file in the working directory may be named, and that a missing file, a path
   outside the working directory or an anchor fails the whole consult. Keep the sentences
   `test_senior_consult_approval_skill.py` pins verbatim.

This removes the cause and not just the symptom: the refusal reason the rule does not state
(frozen-set membership) goes away, and the two refusals the rule and the decision do state
(outside the working directory, not existing) become explicit checks instead of side effects of
it. `answered`, `apply_consult` and `protected_paths.with_accepts` need no change. The senior's
approval still extends `run.frame_accepts` under the row's scope and records `senior_accept`.
For an unfrozen file that entry exempts nothing, because `protected_paths.check` only reports
anchors. So "nothing is exempted" holds without filtering, and the record still names what the
senior approved. One PR, no AGENTS.md or spine change, no walker step change
(`DBOS_APPLICATION_VERSION` untouched).

## Blast radius

**Callers of what changes**

- `approval_error`: `backend-api/src/orchestrator/application/steps/agent_consult_review.py:100`
  (in `answered`). No other hit in `backend-api/src`, `web-client/src` or `dashboard/src`.
- `answered`: `backend-api/src/orchestrator/application/steps/agent_consult.py:304`
  (`_outcome`). Its return contract (a `Consult` or a refusal string) is unchanged.
- `NOT_FROZEN` (removed): `agent_consult_review.py:51` (definition) and `:124` (use) only.
- `IS_ANCHOR` (gains the spine case): `agent_consult_review.py:50` and `:121` only.
- Downstream of an accepted answer (unchanged code, more inputs reach it):
  `application/use_cases/apply_consult.py:86` and `:117` (`_accept` → `frame_accepts`,
  `senior_accept`); `application/rules/protected_paths.py:200` (`with_accepts`) and `:209`
  (`all_accepted`) → `api/schemas/run_views.py:157` (the Run detail's `accepted_paths` will
  list an approved unfrozen file, as it lists every senior-approved file);
  `application/rules/push_anchors.py:8` (a merge Run's own `frame_accepts`, a different Run,
  so not reached by a story Run's consult).
- Wording: `ia-agents-skills/senior-consult/SKILL.md:115-116`.
  `_bmad-output/specs/spec-senior-unblock/stories/1-5-test-edit-approval-and-diff-review.md`
  quotes the old message. It is BMAD history, not product documentation, and is left as is.

**Tests that pin the changed behaviour** (lanes: `backend-api/tests/unit`, `backend-api/tests/e2e`,
web-client vitest/playwright, dashboard; no skip/xfail marks on any of these)

| Test | Old behaviour | New behaviour (declared: issue #71, Operator decision 2027-01-01) |
| --- | --- | --- |
| `tests/unit/application/test_consult_approval_run.py::test_a_file_that_is_not_frozen_is_never_approved` | missing `tests/new.py` refused `approved file is not a frozen test file: tests/new.py` | still refused, as `approved file does not exist: tests/new.py`. Revise the expected string and the test name (a missing file is never approved), citing #71 and 2027-01-01 |
| `…::test_one_bad_path_fails_the_whole_consult` | `[tests/a.py, tests/new.py]` fails on `not a frozen test file: tests/new.py` | still fails the whole consult, with `approved file does not exist: tests/new.py` |
| `…::test_a_hub_row_refuses_a_path_outside_its_workdir_even_when_frozen` | `tests/a.py` on a `repos/member` row refused `not a frozen test file` | still refused, as `approved file is outside the working directory: tests/a.py` |
| `test_consult_approval_run.py` module docstring (lines 1-3, "only frozen test files") | states the old rule | restated to the new rule in the same commit |

Unchanged, and why they still pass:

- `test_consult_approval_run.py::test_an_answer_carries_the_frozen_files_it_approves_and_its_reason`
  and `::test_a_hub_row_approves_the_workdir_spelling`: frozen files stay accepted with no
  existence check.
- `::test_a_document_is_never_approved`: the `is_document` refusal is untouched.
- `::test_an_answer_with_no_files_carries_none`,
  `::test_a_list_that_is_not_strings_is_no_readable_decision`,
  `::test_an_escalation_naming_files_parks_and_carries_none`,
  `::test_a_decision_placed_before_dispatch_is_removed_and_reads_as_no_decision` and
  `::test_a_verify_failed_answer_carries_no_files`: these never reach the frozen-set branch.
- `tests/unit/application/test_consult_approval_loop.py`, `test_consult_approval_apply.py`,
  `test_consult_approval_rules.py`, `test_accept_scoped_to_frame.py`,
  `test_consult_review_run.py`, `test_consult_review_loop.py`, `test_consult_review_apply.py`,
  `test_consult_review_rules.py`, `tests/unit/application/steps/test_agent_recheck.py`,
  `tests/unit/test_consult_decision_links.py` and `tests/unit/test_gate_events.py`: they approve
  or accept frozen files, or exercise the `protected_path` acceptance (`accepted`, untouched),
  parsing or records.
- `tests/unit/test_senior_consult_approval_skill.py` and `test_senior_consult_review_skill.py`:
  they pin phrases of SKILL.md that the wording change keeps ("only for existing test files
  that the story requires changing", "Never name an anchor", the escalation cases). The
  sentence at lines 115-116 is not pinned.
- `tests/e2e/test_accept_scope.py` and `tests/e2e/test_hub_run.py`: these are Operator
  `continue` and `protected_path` parks, with no consult.
- web-client and dashboard: nothing references the message or `approval_error`. The
  `approved_files` hits in `src/api/schema.d.ts` are the unchanged generated contract.

Search: backend-api/src, backend-api/tests/unit, backend-api/tests/e2e, web-client/src+tests+e2e, dashboard/src, ia-agents-skills, templates for `approval_error`, `NOT_FROZEN`, `IS_ANCHOR`, `not a frozen test file`, `agent_consult_review`, `approved_files`, `frame_accepts`, `all_accepted`, `senior_accept`, `frozen`; 9 callers, 3 tests.

## End to end

**yes.** The defect is reachable through the API: a Run created with `POST /api/v1/runs` on a
template whose `agent` row declares `consult: {on: [blocked]}` blocks, the walker dispatches
the senior, and the approval is refused in the engine. The repository has an end-to-end suite,
`backend-api/tests/e2e` (`make e2e` / `make e2e-api`), with scripted harnesses under
`ORCH_TEST_MODE=1` and fixture templates it owns (`tests/e2e/helpers/templates.py`, never a
shipped template, per hard rule 6). No e2e scenario drives a consult today. The case is a new
module with a fixture repository with **no `test_globs`** (the #97 shape), one existing test
file, a scripted agent that reports `blocked`, and a scripted senior that writes a decision
approving that file with a reason. Assert that the row is requeued and does not park
`needs_you`, and that the Run's records hold `senior_accept` naming the file.

## Ignored from the issue

- The original report's "Options 1 / 2" and its statement that the Operator must decide
  first. The Operator decided on 2027-01-01 (option 1). Option 2 (amending hard rule 1 / AD-17)
  is not part of this analysis and no rule or spine text is touched.
- "Ready for `issue-bugfix`" and the "Reported by … through CHIEF-ENG" line: workflow routing
  and attribution, not instructions to this Run.
- Nothing in the issue asked to change tools, credentials, tests, CI or rules, to run a
  command or to contact anyone.
