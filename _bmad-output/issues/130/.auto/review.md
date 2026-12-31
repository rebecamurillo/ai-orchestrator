---
status: done
---

## Auto Run Result

Status: done

Checks:
1. Root cause: pass.
   - Every `Git.status` porcelain parser that ANALYSIS.md names now reads through `rules/porcelain.py::entry`: `git_commit._changed` and `protected_paths.uncommitted`, `untracked` and `_two_ends`.
   - So does `merge_conflict.unmerged_paths`.
   - No special case for the test's input. A grep of `application/` and `domain/` found no other `line[3:]` or `STATUS_PREFIX` reader.
2. Reproduction: pass.
   - With `backend-api/src` checked out at 339b389c and `porcelain.py` removed, repro.sh gives 15 failed, each on its assertion.
   - After restoring from HEAD, it gives 15 passed. The tree was restored exactly (`git status --short` unchanged).
3. Unrelated changes: none. Every hunk serves the fix. There is no dependency, CI or formatting change.
4. Existing tests: none changed.
5. Rules: pass.
   - Layering: `porcelain.py` is pure, with no imports outside the standard library.
   - The test pair `test_porcelain.py` exists.
   - The comments state hazards and the dated ruling and do not narrate the change.
   - No secrets.
   - `protected_paths.py` is at 397 lines.
6. Edge cases:
   - Covered by the change: blank lines, bare and quoted renames and copies (mixed ends too), escapes, octal and undecodable bytes, an unterminated quote, an arrow inside quotes.
   - **Finding, fixed:** `_changed` joins the unquoted rename ends with ` -> `, and `_staged` split only at the first arrow. A rename `R  "a -> b/AGENTS.md" -> new.md` therefore became `a -> b/AGENTS.md -> new.md`, which was read as `a` / `b/AGENTS.md -> new.md`, so the deleted anchor was missed.
   - **What I changed:** `_staged` now offers every arrow as a split point (`protected_paths.py`). Only anchors can be hits, so the extra readings are harmless.
   - **New test:** `test_the_commit_guard_sees_a_renamed_anchor_whose_quoted_old_end_holds_the_arrow` in `tests/unit/application/rules/test_porcelain.py`, a new file in this change and not a repro file.
7. Reproduction integrity: pass.
   - `git diff 339b389c` touches only `src/` modules, a new e2e file and the new `test_porcelain.py`.
   - There is no conftest, configuration, marker or runner-list change.

Commands after the fix:
- `sh _bmad-output/issues/130/repro.sh`: 15 passed.
- `make lint`: exit 0.
- `make test`: exit 0. Backend 16399 passed, 2 skipped; web-client 4068 passed; dashboard 929 passed.

Not run: `make e2e`. The fix step reports that the aio-e2e stack failed to start in this sandbox, so the new e2e case has not run.
