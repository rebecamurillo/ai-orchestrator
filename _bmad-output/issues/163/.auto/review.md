---
status: done
---

## Auto Run Result

Status: done

### Checks

1. **Root cause.** Each place ANALYSIS.md names now redacts where the text is created:
   - `infrastructure/harness/facts.py`: `RedactingLogFacts` takes a `run_values` resolver and uses `redact_all` over the instance secrets plus `redaction_forms`. The three storing roots pass `project_log_values`.
   - `session_turn._reply`: redacts before the cap.
   - `agent_tail._route`: redacts the routed result and the blocking condition.
   - `agent_consult._parked`, and the inline `FAILED` reason in `offer`.

   There is no special case for the test's input.
2. **Reproduction.** With `backend-api/src` reverted, repro.sh gives 8 failed, 3 passed (AssertionErrors with the clear value). With the fix restored, 11 passed. The tree was restored exactly, and `git status` is unchanged.
3. **Unrelated changes.** None. `git diff origin/main` also shows `shell.py`, deleted `test_shell_project_env*` files and guide edits. Those come from origin/main moving ahead (#156, `d71b7b9ba`) after this branch's merge base `08001fc20`, not from this change. Against the merge base and the repro commit, only the 8 source files and 3 new test files differ.
4. **Existing tests.** None changed.
5. **Rules.**
   - Layering: `make lint` passes, including import-linter. The application code imports only `domain.redaction`.
   - Test pairs: pass.
   - No secrets: the test values are dummies, and the instance token comes from the existing `env` fixture.
   - Comments state the constraint (redact before the cap) and the ruling (AD-34).
6. **Edge cases.**
   - Empty or missing values: `()` without a `run_env`; `redacted` returns the same object; `redact_all` skips blanks.
   - Boundary: a value at the reply cap is redacted before capping, and a test covers it.
   - Another Project: covered by a test.
   - Escaped forms: come from `redaction_forms`.
   - Decryption failure: raises, as #162's readers do; not tested here (listed in PR.md "Not verified").
7. **Repro unchanged.** `git diff 5c0a72069` (the commit "test: reproduce issue #163 (orchestrator)") touches only `backend-api/src/**` plus 3 new untracked test files and `fix.md`. No conftest, fixture, marker or runner-config change. repro.sh and the files in repro-files.txt are unchanged.

### Findings

- Not fixed, because it is outside the declared scope (not a park reason) and fixing it would widen the change: senior-written text outside park reasons is still stored as written. This is the `senior answered: <line>` row reason at `agent_consult.py:315`, the consult record's answer, and `senior_answer` gate records, which chat lists as answers. Recorded in PR.md "Not verified".
- Nit, not fixable here (repro file): the `TypeError` fallback and `# type: ignore[call-arg]` in `test_facts_project_redaction.py::wrapped` are now dead code. Lint passes.
- The new e2e case was not run (no docker stack in this Run).

### Fixed by this review

Nothing. No defect within scope needed a change.

### Commands

- `sh _bmad-output/issues/163/repro.sh`: 11 passed.
- `make lint`: pass.
- `make test`: pass (backend 16730 passed, 2 skipped, coverage met; web-client 4083 and dashboard 929 vitest tests passed).
