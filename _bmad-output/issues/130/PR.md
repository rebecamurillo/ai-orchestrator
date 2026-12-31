# fix: commit guard misread porcelain paths git quotes (#130)

## Defect

An agent wrote `my dir/AGENTS.md`. The same happens with any anchor or existing test file whose path holds a space, `"`, `\` or a control character. `git.commit` committed the file and did not stop at `protected_path`. The agent tail also let the file through while it was still uncommitted. For any such folder, hard rule 1 and AD-17 were not enforced.

## Root cause

`git status --porcelain` wraps such a path in double quotes and C-escapes it. It does this even with `core.quotePath=false`, which only stops the octal escapes of non-ASCII bytes. The application-side parsers of that output took the text after the status letters as the path and did not unquote it:

- `backend-api/src/orchestrator/application/steps/git_commit.py:210-212` (`_changed`, the commit guard). `line[3:]` of `A  "my dir/AGENTS.md"` keeps the quotes. `PurePosixPath(...).name` is then `AGENTS.md"`, so the string matches neither the `AGENTS.md` basename nor any literal anchor.
- `backend-api/src/orchestrator/application/rules/protected_paths.py:125`, `:148` and `:339-340` (`uncommitted`, `untracked`, `_two_ends`). These feed the agent tail, the session checks and the merge-edit check.
- `backend-api/src/orchestrator/application/rules/merge_conflict.py:14` (`unmerged_paths`).

The comment at `infrastructure/git/worktrees.py:61-64` said that `core.quotePath=false` "prints the bytes", and the parsers were written on that belief.

## Fix

- New pure module `application/rules/porcelain.py`. `entry(line)` returns a line's status code and its paths: two for `R`/`C`, otherwise one.
  - A path that opens with `"` is read as a C string. It decodes `\" \\ \a \b \t \n \v \f \r` and `\ooo`, collecting the bytes and decoding them as UTF-8 with `surrogateescape`.
  - The rename arrow ` -> ` is only looked for outside quotes.
  - A bare path is taken as it is.
- `protected_paths.uncommitted`, `untracked`, `git_commit._changed` and `merge_conflict.unmerged_paths` now read lines through `entry`. `_changed` keeps its output shape (`old -> new` for a rename), built from the unquoted ends. The `ProtectedPaths.check(changed=…)` signature does not change.
- `protected_paths._staged` now offers a split at every ` -> ` in a commit-guard entry, not only the first. Once a rename's unquoted old end holds the arrow itself (`"a -> b/AGENTS.md" -> new.md`), the first split would miss the anchor. Every reading is still checked against the anchors only, so the extra readings cannot create a hit on a non-anchor.
- The comment in `infrastructure/git/worktrees.py` now says what `core.quotePath=false` actually covers. The git command is unchanged.

## Tests

- Reproduction: `sh _bmad-output/issues/130/repro.sh` runs `tests/unit/application/rules/test_porcelain_quoted_paths.py` and `tests/unit/test_subprocess_git_quoted_status.py`. The second file uses real git through `SubprocessGit`.
  - With the production change reverted to the reproduction commit: 15 failed, each on its assertion. For example, the commit guard returned `done` instead of parking `protected_path`, and it read `Change(path='"my dir/AGENTS.md"')`.
  - With the fix: 15 passed.
- New `tests/unit/application/rules/test_porcelain.py`, the test pair of `porcelain.py`. It covers:
  - bare, quoted and mixed renames and copies
  - an arrow inside quotes or inside a bare non-rename path
  - every C escape, and octal UTF-8 sequences
  - undecodable bytes, a backslash that starts no escape, and an unterminated quote
  - the commit guard on a rename whose quoted old end holds the arrow
- New e2e case `tests/e2e/test_quoted_anchor_path.py`. It uses the suite's fixture template pair: a scripted agent leaves `my dir/AGENTS.md` uncommitted, and the Run must park `protected_path` naming the path unquoted.
- No existing test was changed. Every existing fixture uses bare paths, which are read exactly as before.
- `make lint`: exit 0.
- `make test`: exit 0. Backend 16399 passed, 2 skipped; web-client 4068 passed; dashboard 929 passed.

## Not verified

- The e2e case has never run. During the fix step, `make e2e` stopped before any test ran: the aio-e2e backend container exited 127 at start-up in that sandbox. It has only been collected (`pytest --collect-only`: 1 test).
- A rename whose path holds ` -> ` was checked against hand-written porcelain lines only. No command in this Run produced it with real git.
- Behaviour was checked only with the git version installed in this environment.
