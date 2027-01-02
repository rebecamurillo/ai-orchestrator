---
status: done
---

## Auto Run Result

Status: done

Root cause confirmed as ANALYSIS.md states (terminal_poll.py:133-136 two-commit write; spend.py stamping `read_at` before the Gateway call).

Files changed:
- `backend-api/src/orchestrator/application/jobs/terminal_poll.py`: the threshold path now reads the latest agent attempt and `git.head_sha` before the lock (`_closed_attempt`, which replaces `_record_end_sha`). `_store` writes `end_sha` and the counter in its locked, status-checked unit of work, in one commit. Docstrings updated.
- `backend-api/src/orchestrator/application/use_cases/spend.py`: `record_attempt_spend` and `_timed_read` take `read_at` and the read id right after `gateway.spend_for_attempt` returns, and `gateway_read_for` is passed that id.
- `backend-api/tests/unit/application/test_spend_read_time.py`: both tests revised, as declared in ANALYSIS.md Blast radius (issue #172, 2027-01-02, cited in the docstring). The fake call now advances the clock for its own duration and records its return time. The lock wait is simulated by advancing the clock in `get_for_update`. The assertions pin the return time (T0+10s), not the start time. Both tests were checked to fail against the old code.
- `backend-api/tests/unit/application/test_terminal_poll_cancelled_at_threshold.py`: only the stale in-test comment was corrected, citing #172. The assertions are unchanged. The `except DomainError` branch is now covered by the repro file's cancel-after-commit test.

e2e: no (per ANALYSIS.md), so no e2e case was added.

Commands:
- `sh _bmad-output/issues/172/repro.sh`: 6 passed
- `make lint`: exit 0
- `make test`: exit 0 (backend 16766 passed, 2 skipped; 100 % branch coverage on domain/application held; web-client 929 passed; dashboard 4083 passed)
