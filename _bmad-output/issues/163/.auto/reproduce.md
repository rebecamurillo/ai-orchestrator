---
status: done
---

## Auto Run Result

Status: done

Test files (unit level, as ANALYSIS.md names):
- backend-api/tests/unit/infrastructure/harness/test_facts_project_redaction.py
- backend-api/tests/unit/application/test_session_turn_reply_redaction.py
- backend-api/tests/unit/application/steps/test_agent_park_reason_project_redaction.py

Run: `sh _bmad-output/issues/163/repro.sh` (exit 1 today; 8 failed, 3 passed — the passing
three are the "no values / another Project reads in clear" companions).

Last lines of the failing output:

```
E             's3cr3t-value' is contained here:
E               ust rotate s3cr3t-value

tests/unit/application/steps/test_agent_park_reason_project_redaction.py:71: AssertionError
=========================== short test summary info ============================
FAILED tests/unit/infrastructure/harness/test_facts_project_redaction.py::test_a_stored_command_and_path_carry_stars_in_place_of_a_project_value
FAILED tests/unit/infrastructure/harness/test_facts_project_redaction.py::test_an_instance_credential_is_still_redacted_alongside_the_project_values
FAILED tests/unit/application/test_session_turn_reply_redaction.py::test_a_stored_reply_carries_stars_in_place_of_a_project_value
FAILED tests/unit/application/test_session_turn_reply_redaction.py::test_a_json_escaped_project_value_in_a_reply_is_redacted_too
FAILED tests/unit/application/test_session_turn_reply_redaction.py::test_a_value_at_the_cap_is_redacted_before_the_reply_is_capped
FAILED tests/unit/application/steps/test_agent_park_reason_project_redaction.py::test_a_blocked_story_files_condition_parks_without_the_project_value
FAILED tests/unit/application/steps/test_agent_park_reason_project_redaction.py::test_a_protected_path_park_names_the_blocked_condition_without_the_project_value
FAILED tests/unit/application/steps/test_agent_park_reason_project_redaction.py::test_an_escalated_consult_parks_the_seniors_view_without_the_project_value
8 failed, 3 passed in 0.27s
```

Notes for the fix:
- The facts tests build `RedactingLogFacts(inner, secrets, run_values=<resolver>)`, the
  keyword ANALYSIS.md's fix names. Today that raises TypeError; the test then builds the wrapper
  the way the registry does now (no resolver), so it fails on the stored-command assertion, not
  on construction. Once the fix lands, the `# type: ignore[call-arg]` and the fallback branch
  in `wrapped()` can go.
- Every failure is an AssertionError showing the clear value in the stored command/path, the
  stored reply, or the park reason.
