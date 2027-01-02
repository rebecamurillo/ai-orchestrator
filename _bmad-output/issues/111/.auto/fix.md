---
status: done
---

## Auto Run Result

Status: done

Root cause as ANALYSIS.md names it; fixed items 1, 2 and 4 (item 3 dropped by the Operator's decision of 2027-01-01).

Files changed:
- `backend-api/src/orchestrator/application/jobs/initiative_pr_check.py` — optional `records: RunRepositoryRecords | None = None` port; `_build_keys` returns no key (logs `build pushed no commit`) when the done build Run's `.` record has `base_tip` and `head_pushed` both known and equal; otherwise unchanged.
- `backend-api/src/orchestrator/infrastructure/github/pull_requests.py` — `contained` quotes `base`/`head` with `quote(name, safe="/")` and sends `per_page=1`.
- `backend-api/src/orchestrator/infrastructure/jobs.py` — the scheduled job passes `records=SQLAlchemyRunRepositoryRecords(session)`.

No existing test changed; repro.sh, repro-files.txt and the listed test files are byte-identical to commit 9c598a7f. `e2e: no` in ANALYSIS.md, so no e2e case added.

Commands:
- `sh _bmad-output/issues/111/repro.sh` — pass (7 passed)
- `make lint` — pass (exit 0)
- `make test` — pass (exit 0; backend 16575 passed, 2 skipped; web-client 4083 passed; dashboard 929 passed)
