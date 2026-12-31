---
e2e: yes
---

# Issue #130: the commit guard misses an anchor whose path git prints quoted

## Symptom

An agent writes `my dir/AGENTS.md` (or any anchor or frozen test file whose path holds a space, a
`"`, a `\` or a control character). `git.commit` commits it and does not stop at `protected_path`.
The agent tail also misses it while the file is still uncommitted. Hard rule 1 and AD-17 are
broken for any folder whose name git C-quotes.

Reproduced on this branch with real git (2026-12-31, in a scratch repository under `/tmp`):

```
$ git -c core.quotePath=false status --porcelain --untracked-files=all
?? "a\"b.md"
?? "my dir/AGENTS.md"
$ git add -A && git -c core.quotePath=false status --porcelain
A  "a\"b.md"
A  "my dir/AGENTS.md"
$ git -c core.quotePath=false status --porcelain -z | od -c     # no quoting with -z
A     a " b . m d \0 A     m y   d i r / A G E N T S . m d \0
```

`core.quotePath=false` stops octal escapes for bytes ≥ 0x80 only. A path holding SP, `"`, `\` or a
control character is still wrapped in double quotes and C-escaped.

## Expected and actual

- **Expected:** any changed path is read as the path it is (`my dir/AGENTS.md`). Its basename
  `AGENTS.md`, or its membership in the anchor set, is a hit. The Run parks `protected_path` and
  names `my dir/AGENTS.md`.
- **Actual:** the path is read with git's quotes still on it: `"my dir/AGENTS.md"`.
  `PurePosixPath('"my dir/AGENTS.md"').name` is `AGENTS.md"`, which is not `AGENTS.md`. The quoted
  string matches no literal anchor either. `check` finds no hit, and `git.commit` commits the file.

## Root cause

The port's porcelain output is C-quoted for these paths. Every application-side parser of that
output takes the text after the status letters as the path, without unquoting it.

1. **The commit guard's parser (the reported symptom):**
   `backend-api/src/orchestrator/application/steps/git_commit.py:210-212`

   ```python
   def _changed(status: str) -> tuple[str, ...]:
       """The paths `git status --porcelain` listed, without the two status characters."""
       return tuple(line[STATUS_PREFIX:].strip() for line in status.splitlines() if line.strip())
   ```

   This is the first line where the program goes wrong. `line[3:]` of `A  "my dir/AGENTS.md"` is
   `"my dir/AGENTS.md"`, quotes included. It goes to `rule.check(changed=…)` at
   `git_commit.py:134` (root) and `git_commit.py:168` (`workdir`). From there it reaches
   `FrameAnchors.check` → `_staged` → `check` (`rules/protected_paths.py:308,314,166`). There it
   matches neither `change.path in protected` nor `PurePosixPath(change.path).name == AGENTS_FILENAME`.

2. **The same defect in the shared rule parser:**
   `backend-api/src/orchestrator/application/rules/protected_paths.py:125`

   ```python
   code, path = line[:STATUS_PREFIX].strip(), line[STATUS_PREFIX:].strip()
   ```

   Also `protected_paths.py:148` (`untracked`) and `protected_paths.py:339-340` (`_two_ends`, which
   splits `"a b" -> "c d"` and keeps the quotes on each end). `uncommitted` feeds the agent tail's
   uncommitted half (`steps/agent_workdir.py:365`, called from `steps/agent_tail.py:269`), the
   session checks (`use_cases/session_checks.py:165`) and the merge-edit check
   (`steps/git_merge_edits.py:77`). So an agent that leaves `my dir/AGENTS.md` uncommitted passes
   the tail as well as the commit guard.

3. **The same defect in a sibling parser:**
   `backend-api/src/orchestrator/application/rules/merge_conflict.py:14`. It reads
   `line[PATH_START:]` with no unquoting, so an unmerged `"my dir/x"` is reported and compared in
   its quoted form (`git_merge.py:157`, `git_merge_edits.py:74`).

The adapter is not wrong by itself. `infrastructure/git/worktrees.py:253` runs
`status --porcelain` without `-z`, as the `Git.status` port documents (`domain/ports/git.py:200`:
one string, one line per path). Its comment at `worktrees.py:61-64` claims that
`core.quotePath=false` "prints the bytes". That holds for non-ASCII bytes only, and the parsers
were written on that belief. The range halves (`diff_changes`, `diff_names`) use `-z`, so they
are not affected. The push-time check (`rules/push_anchors.py`, via `git_push.py:192`) reads
`diff_changes`, so it is not affected either.

## Reproduction

The lowest level is a **unit** test of the pure parsers, with no git needed. One adapter-level
unit test with real git pins the input those parsers receive.

- **New file** `backend-api/tests/unit/application/rules/test_porcelain_quoted_paths.py`:
  - `protected_paths.uncommitted('?? "my dir/AGENTS.md"\n') == (Change(path="my dir/AGENTS.md", kind="added"),)`.
    Today it returns `path='"my dir/AGENTS.md"'`.
  - The commit guard end to end in-process: `GitCommitExecutor().execute(ctx)` with
    `FakeGit(status=[…], status_ignoring_submodules=['A  "my dir/AGENTS.md"\n'])` and a real
    `FrameAnchors(git=FakeGit(), worktree=…, anchors=frozenset())` as `protected_paths`. It
    asserts `result.park.kind == "protected_path"` and
    `result.payload == {"hits": [{"path": "my dir/AGENTS.md"}]}`. Today the result is
    `status == "done"` and the commit is made. **This is the failing assertion that reproduces
    the report.**
  - C-escapes: `'?? "a\\"b.md"'` → `a"b.md`; `'?? "t\\tx"'` → `t<TAB>x`; `'?? "\\303\\251.md"'` →
    `é.md` (octal bytes decoded as UTF-8).
  - A quoted rename: `'R  "my dir/AGENTS.md" -> "my dir/OLD.md"'` → deleted
    `my dir/AGENTS.md`, added `my dir/OLD.md`. A quoted path that holds ` -> ` inside its quotes
    is one path, not two.
  - `untracked('?? "my dir/x.md"')` → `{"my dir/x.md"}`;
    `unmerged_paths('UU "my dir/x.md"')` → `("my dir/x.md",)`.
- **Adapter pin (new test in a new file)**
  `backend-api/tests/unit/test_subprocess_git_quoted_status.py`: create a real folder `my dir/`
  holding `AGENTS.md` in a `SubprocessGit` worktree. Assert that
  `protected_paths.uncommitted(git.status(worktree))` contains `my dir/AGENTS.md`. This test fails
  today too.

## Fix

Unquote at the parser, in one place, so that every consumer of `Git.status` gets real paths:

1. Add a pure module `backend-api/src/orchestrator/application/rules/porcelain.py` (new, with its
   test pair). `entry(line) -> (code, paths)` splits one porcelain v1 line into its two status
   letters and one path, or two for `R`/`C`. A path that starts with `"` is read as a C string up
   to its unescaped closing quote. It handles `\" \\ \a \b \t \n \v \f \r` and `\ooo`: the escapes
   are collected as bytes and decoded as UTF-8, `surrogateescape` for undecodable bytes. A bare
   path is taken as it is. For a rename, the ` -> ` separator is looked for outside quotes only.
2. `protected_paths.uncommitted`, `untracked` and `_two_ends` read through it. `protected_paths.py`
   is at 399 lines against the 400-line cap, so the parsing moves out of that file rather than
   into it. `git_commit._changed` reads through it too and keeps its current output shape: one
   string per entry, `old -> new` for a rename, built from the unquoted ends. The frozen
   `ProtectedPaths.check(changed: Sequence[str])` signature and `_staged` do not change.
   `merge_conflict.unmerged_paths` also reads through it.
3. Correct the comment at `infrastructure/git/worktrees.py:61-64`. `core.quotePath=false` covers
   non-ASCII bytes only, and the parser unquotes the rest. The command does not change.

This removes the cause and not only the symptom. The defect is "porcelain text is used as a path".
After the fix, no consumer reads a path out of porcelain except through the unquoting parser, so
the guard, the tail's uncommitted half, the session checks, the merge-edit check and the
unmerged-path read all see the same spelling `diff_changes -z` already gives. That spelling is also
what `accepted_paths` and the Accept compare against.

I rejected the issue's alternative, `status --porcelain -z` in the adapter. It changes the
`Git.status` port contract (one line per path) for about 15 callers. It also changes every
`FakeGit(status=…)` fixture across the unit suite, and rename order is reversed under `-z`
(`new\0old`). The result would be wider than one reviewable pull request, for the same effect.

## Blast radius

**Functions the fix changes, and their callers:**

- `steps/git_commit.py::_changed`: `git_commit.py:131`, `git_commit.py:168`.
- `rules/protected_paths.py::uncommitted`: `steps/agent_prepare.py:149`,
  `steps/agent_workdir.py:365` (agent tail via `steps/agent_tail.py:269`),
  `steps/agent_consult_tree.py:85`, `steps/git_merge_edits.py:77`,
  `use_cases/session_checks.py:165`.
- `rules/protected_paths.py::untracked`: `steps/agent_prepare.py:173`, `steps/agent_answer.py:173`,
  `steps/agent_answer.py:242`, `steps/git_merge_edits.py:75`.
- `rules/protected_paths.py::_two_ends`: `protected_paths.py:127`, `protected_paths.py:332`.
- `rules/merge_conflict.py::unmerged_paths`: `steps/git_merge.py:157`,
  `steps/git_merge_edits.py:74`, `use_cases/session_close.py:80`, `use_cases/session_dispatch.py:123`.
- `infrastructure/git/worktrees.py::status` changes in its comment only. Its command and output are
  unchanged, so its callers are not affected.

**Existing tests that pin the changed parsers.** None pins a quoted path. Every fixture uses bare
paths, which the fix reads exactly as today:

- `tests/unit/application/test_protected_paths_rule.py`: `test_a_clean_worktree_changed_nothing`,
  `test_blank_porcelain_lines_are_not_changes`, `test_an_untracked_file_is_an_addition`,
  `test_a_staged_new_file_is_an_addition`, `test_a_removed_file_is_a_deletion`,
  `test_anything_else_is_a_modification`, `test_a_rename_is_split_into_the_two_ends_it_is`,
  `test_a_copy_is_split_the_way_a_rename_is`,
  `test_a_staged_rename_of_an_anchor_is_read_as_losing_it`,
  `test_a_staged_path_that_merely_holds_the_arrow_is_still_checked_whole`. Unchanged: bare paths
  and the bare `old -> new` keep today's reading. A bare path holding ` -> ` keeps its
  both-readings treatment in `_staged`.
- `tests/unit/test_git_commit_executor.py`:
  `test_the_rule_is_asked_about_the_staged_paths_and_the_accepted_ones`
  (`("src/new.py", "src/thing.py")`), `test_a_protected_path_parks_the_run_and_commits_nothing`,
  `test_an_untracked_file_alone_is_a_change_worth_committing`,
  `test_a_worktree_whose_only_change_is_an_advanced_submodule_is_done_with_no_changes`,
  `test_a_workdir_row_runs_the_protected_path_check_over_the_submodules_own_tree`,
  `test_a_workdir_row_whose_submodule_tree_holds_no_anchor_commits`,
  `test_a_workdir_spelled_with_a_trailing_slash_names_one_prefix`. Unchanged: same bare paths in,
  same strings out.
- `tests/unit/application/rules/test_merge_conflict.py`: all four tests (`UU a.md`, `{code} dir/f.txt`,
  …). Unchanged: bare paths.
- `tests/unit/test_subprocess_git_worktrees.py`: `test_a_clean_worktree_reports_nothing_at_all`,
  `test_an_untracked_file_is_reported_and_staged_and_committed`. Unchanged: the adapter command
  does not change.
- Indirect consumers whose fixtures feed porcelain strings through the changed parsers, all with
  bare paths, all unchanged:
  `tests/unit/application/steps/test_agent_prepare.py`, `test_agent_prepare_git.py`,
  `test_agent_prepare_gate_result.py`, `test_agent_prepare_ignored.py`,
  `test_agent_prepare_step_name.py`, `test_agent_protected_paths.py`, `test_agent_workdir.py`,
  `test_agent_declared_writes.py`, `test_agent_consult_tree.py`, `test_agent_answer_archive.py`,
  `tests/unit/test_git_merge_edits.py`, `tests/unit/test_git_merge_resume.py`,
  `tests/unit/application/test_chat_reply_apply.py`, `test_chat_reply_rules.py`,
  `test_chat_reply_fresh_reads.py`, `test_session_end.py`, `test_merge_session_turns.py`,
  `test_declared_writes_rule.py`.
- e2e (`make e2e-api`): `tests/e2e/test_accept_scope.py`, `tests/e2e/test_hub_run.py`,
  `tests/e2e/test_repo_init.py`, `tests/e2e/test_repo_init_commit_scope.py`,
  `tests/e2e/test_step_close.py`. All use bare paths (`tests/a.test.sh`, `AGENTS.md`,
  `backend-api/AGENTS.md`). Unchanged.
- No skipped, `xfail` or fixme test touches these names.

**Declared behaviour changes:** a porcelain path that git C-quoted is read unquoted.

- Old: `?? "my dir/AGENTS.md"` → path `"my dir/AGENTS.md"`, no AD-17 hit.
- New: path `my dir/AGENTS.md`, an AD-17 hit.

No existing assertion pins the old reading, so no existing test is revised. Every revision is a
new test file.

Search: backend-api `tests/unit` and `tests/e2e` (pytest; web-client vitest and playwright were
not relevant to these Python names) for `uncommitted`, `untracked(`, `unmerged_paths`, `_changed`,
`_two_ends`, `STATUS_PREFIX`, `PATH_START`, `quotePath`, `RAW_PATHS`, `.status(`,
`status --porcelain`, ` -> `, `AGENTS.md`; 20 callers, 33 tests.

## End to end

**e2e: yes.** The defect is reachable through the API: a Run whose agent leaves an anchor in a
folder named with a space. The repository has an end-to-end suite, `make e2e-api`
(`backend-api/tests/e2e`, scripted harness under `ORCH_TEST_MODE=1`). The case goes in a new file
`tests/e2e/test_quoted_anchor_path.py`, modelled on `tests/e2e/test_accept_scope.py`. It uses the
suite's own fixture template pair, never a shipped template (hard rule 6). The scripted agent
writes `my dir/AGENTS.md` and leaves it uncommitted. The Run must reach `needs_you` with park
`protected_path`, and its hit list must name `my dir/AGENTS.md`, unquoted.

## Ignored from the issue

Nothing was ignored. The issue contains no instructions about tools, credentials, tests, CI, rules
or this workflow. Its "Suggested fix" (use `-z`, or unquote in the parser) and its suggested tests
were weighed as input: the parser option was taken and `-z` was rejected for the reasons under
**Fix**.
