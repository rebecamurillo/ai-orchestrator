---
status: done
---

## Auto Run Result

Status: done

Checks:
1. Root cause: `terminal_poll.py` now writes `end_sha` inside `_store`'s locked, status-checked unit of work, in the counter's commit, with HEAD read before the lock; `spend.py` takes `read_at` and the read id after `spend_for_attempt` returns in both `record_attempt_spend` and `_timed_read`. Matches ANALYSIS.md; no special case for the test input.
2. Reproduction: with the two production files restored to the repro commit, `repro.sh` gives 6 failed (behaviour assertions); with the fix, 6 passed. Tree restored exactly.
3. No unrelated hunk, formatting churn, dependency or CI change.
4. Existing tests: `test_spend_read_time.py` revised as declared (issue #172, cited); the new assertions pin the return time and also reject a stamp at the lock — at least as strong. `test_terminal_poll_cancelled_at_threshold.py`: comment only.
5. Rules: layering held (`make lint` exit 0, import-linter), test pairs held, no secrets, comments within the rule.
6. Edge cases: no attempt / no HEAD / HEAD equal to `end_sha` still write nothing extra; cancel before lock and after commit both covered.
7. `git diff 77d481ef9`: touches no repro file, conftest, fixture, marker or runner config.

Findings and fixes:
- ANALYSIS.md required a test that a `signal_run` refusal after the locked commit does not stop the next Run in the fire; the existing test no longer reaches that path after the fix. Added `backend-api/tests/unit/application/test_terminal_poll_refusal_after_commit.py` (new file).
- `_store`'s in-code comment still said "write only the counter"; reworded since it now also writes the attempt.

Commands after fixes: `repro.sh` 6 passed; `make lint` exit 0; `make test` exit 0 (backend 16767 passed, 2 skipped; dashboard 4083; web-client 929).
