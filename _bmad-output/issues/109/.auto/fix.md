---
status: done
---

## Auto Run Result

Status: done

Root cause as ANALYSIS.md names it: `_holders` in `initiative_detail_steps.py` took the newest
Run's round-skip row for a conversation step over the earlier Run's row that closed it.

Fix:
- `backend-api/src/orchestrator/application/use_cases/initiative_detail_steps.py` — `_holders`
  hands the matcher `(run, row, found_row)`. The conversation matcher rejects a row that
  `rules.conversation.round_skips(row, run.inputs)` leaves out of the Run's round, but only when
  the row found in an earlier Run closed the step (`done`, or a forced `skipped`). With no
  earlier close, the round's skip row stands. The gate matcher is unchanged.
- `backend-api/src/orchestrator/application/rules/initiative_lines.py` — `StripFact.closed_round:
  int | None = None`; `_strip_done` appends ` · round {n}` after the date, before the file names.
- `backend-api/src/orchestrator/application/use_cases/initiative_detail_lines.py` — `strip_of`
  sets `closed_round` to the holder Run's round when the status is `done`, the step is not a merge
  entry and that round is earlier than the initiative's round.
- No payload field was added, so the contract does not change.

New tests (no existing test changed; ANALYSIS.md declares none):
- `backend-api/tests/unit/application/rules/test_initiative_lines_closed_round.py` — the strip
  rule, with and without `closed_round`.
- `backend-api/tests/e2e/test_initiative_step_closed_in_earlier_round.py` (`e2e: yes`) — on a
  fixture hub the module owns: close `intake` with `step_close`, park on `product`, reopen
  `product`, wait for round 2 to park on `product`, then assert that the initiative detail's
  `intake` is `done`, its `run_id` is the round-1 Run and its line carries ` · round 1`.

Commands:
- `sh _bmad-output/issues/109/repro.sh` — passes (5 passed).
- `make lint` — exit 0 (ruff, ruff format, mypy, import-linter 5 kept / 0 broken, eslint,
  prettier, tsc, test pairs, env check).
- `make test` — exit 0: backend 16363 passed, 2 skipped, domain+application coverage 100 %;
  web-client 4068 passed; dashboard 929 passed.
- `pytest --collect-only tests/e2e/test_initiative_step_closed_in_earlier_round.py` — 1 test
  collected.
- `PYTEST_ADDOPTS="-k step_closed_in_round_one" make e2e` — did not reach the tests: the
  disposable `aio-e2e` backend-api container exited 127 at start-up in this sandbox, and the
  trap tore the stack down. The new e2e case has therefore not been run against a live stack.
  No other stack was running, so nothing else was stopped.
