---
status: done
---

## Auto Run Result

Status: done

Root cause confirmed as ANALYSIS.md names it: `post_signal` mapped the signalled Run with
`RunSummaryOut.of(outcome.run)`, which takes no parked row, no row status and no rows. It now
takes `run_read_ports` and, after `handle_signal` has committed, reads `run_rows` and
`park_row_in` and maps with the same three inputs `GET /runs/{id}` uses. `GET /runs/{id}/signals`
is left as it is: the adjacent `park_row_status` gap is out of this issue's scope, and the Blast
radius declares no behaviour change for it.

### Files changed

- `backend-api/src/orchestrator/api/routers/signals.py`: the fix.
- `backend-api/tests/unit/test_session_router.py`: the declared revision (Blast radius, issue
  #107) in `test_the_close_refuses_then_releases_once_the_edit_is_confirmed`. It replaces the
  one assertion that pinned the list-view answer
  (`["skip_step", "skip_story", "cancel"]`), and its comment, with
  `["answer", "skip_step", "skip_story", "skip_epic", "cancel"]` plus equality with a
  `GET /runs/{id}` made afterwards. The revised comment names issue #107, 2026-12-31. This is a
  protected test file, so expect the AD-17 `protected_path` park.
- `backend-api/tests/e2e/test_signal_response_admitted.py` (new, e2e: yes): a budget park over a
  `blocked` agent row on the fake harness, then `budget_raise` above spend. It asserts the POST
  body is `needs_you`, admits `answer`, and equals the `admitted_signals` of a
  `GET /runs/{id}` made right after it.

### Commands

- `sh _bmad-output/issues/107/repro.sh`: passed (2 passed).
- `make lint`: passed (exit 0).
- `make test`: passed (exit 0). Backend: 16276 passed, 2 skipped, domain/application coverage
  at 100 %. web-client vitest: 4068 passed. dashboard vitest: 929 passed.
- `make openapi`: exit 0, no contract drift.
- `ruff check` / `ruff format --check` on the new e2e file: passed.
- `make e2e`: not run. It builds the disposable `aio-e2e` docker stack and runs the whole e2e
  suite, which this Run did not do. So the new e2e case has been linted and type-checked by
  `make lint`, but it has not been run against a stack.
