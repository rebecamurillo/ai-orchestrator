---
status: done
---

## Auto Run Result

Status: done

Root cause confirmed as ANALYSIS.md names it; each of the three writers now writes from a row read under its own lock in the same transaction, and no Gateway call runs under the Run's lock.

Files changed:
- backend-api/src/orchestrator/application/use_cases/writers.py — `_park_dependent` takes the blocking predecessor id and, in both `own_uow` branches, re-reads the dependent with `get_for_update`; it parks (via the unchanged `_write_dependency_park`) only while the row is still `queued`, has an empty `engine_ref` and still lists the predecessor; otherwise it writes nothing (no update, record or announcement, no commit).
- backend-api/src/orchestrator/application/use_cases/spend.py — `reread_gateway_for_run` reads the Gateway for every harness attempt first with no unit of work open, then takes `get_for_update` (NotFound on a missing Run), adds the reads with the trigger, recomputes the five gate columns and commits; `spend_usd` untouched.
- backend-api/src/orchestrator/application/jobs/terminal_poll.py — `_store` keeps its early return, re-reads with `get_for_update` inside the unit of work and writes only `terminal_clean_polls` over that copy, only while it is still `needs_you` with `terminal_session` true.

No existing test changed; no e2e case added (ANALYSIS.md: `e2e: no`). repro.sh, repro-files.txt and the listed test files are unchanged against 178f0487b.

Commands:
- `sh _bmad-output/issues/145/repro.sh` — 11 passed
- `make lint` — exit 0 (ruff, mypy, import-linter, eslint, prettier, tsc/astro check, test pairs, env contract)
- `make test` — exit 0 (backend 16707 passed, 2 skipped, domain/application coverage 100 %; web-client 4083 passed; dashboard 929 passed)
