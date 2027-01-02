---
status: done
---

## Auto Run Result

Status: done

Checks:

1. Root cause: each of the four changes is at the path ANALYSIS.md names: `terminal_poll.py` `_store`/`_poll_one`/`run_terminal_poll`, `spend.py` read time, `signal_run.py::_start_saved_run` lock order, and `worktree_gc.py::_sweep` locked re-read. None of them special-cases the test input. One deviation from ANALYSIS.md: `read_at` is taken just before the Gateway call, not just after it. fix.md documents this, and both times are taken before the lock wait.
2. Reproduction: I applied the production diff in reverse, ran `repro.sh` and got 6 failed. I re-applied the diff and got 6 passed. The tree is as I found it. The tests assert behaviour: no `terminal_resume` and no `end_sha` on a cancelled Run, the next Run still resumed, `read_at` equal to the call time, no `ls_remote` under the lock, and `last_opened_at` kept.
3. Unrelated changes: none. The diff has four production files and one new test file (`test_worktree_gc_locked_reread.py`), which covers the new already-swept/gone branch for the 100 % coverage gate. There is no formatting churn and no dependency or CI change.
4. Existing tests: none changed.
5. Rules: everything stays in `application/` and adds no forbidden import. No status writer was added (AD-8). No retry was added (hard rule 7: the refusal is logged and the Run waits for the next fire). The new test is named after the module it covers and carries the issue id and date. The comments state hazards (lock or stale-copy reasons).
6. Edge cases: a Run gone or already swept under the lock is handled and tested. A refusal in the window after `_store` is caught per Run. Two items are left open and listed in PR.md § Not verified. First, `end_sha` is still written when a cancel lands between `_store` and `terminal_resume`. Second, there is a double-`start` window between the commit and the `engine_ref` write; the base code had the same window, so this change does not widen it.
7. Reproduction integrity: commit `d278d87f7` is the first commit on this branch whose message is exactly the reproduction message. `git diff d278d87f7` touches only the four production files. The untracked files are fix.md and the new coverage test. No conftest, fixture, runner configuration or marker changed.

Fixed: nothing. No defect within scope was found.

Commands: `repro.sh` 6 passed. `make lint` exit 0. `make test` exit 0: backend 16735 passed, 2 skipped, application/domain coverage 100 %; web-client 4083 passed; dashboard 929 passed.
