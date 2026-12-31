---
status: done
---

## Auto Run Result

Status: done

Test file: `backend-api/tests/unit/application/test_anchors_outside_a_loop.py` (unit level, as
ANALYSIS.md names; fixture plans owned by the test, driven through `use_cases.walk.run_row`
with a recording executor, then fed to the real `GitCommitExecutor` and `agent_tail.protected`).

10 tests fail on their assertions today (cases 1-4 and 8-10 of ANALYSIS.md: no `FrameAnchors`
bound outside a loop, commits that should park return `done`, the agent tail returns `None`).
4 guard tests pass today and must keep passing after the fix (case 5 issue-folder writes,
case 6 gate-result.md, case 7 declared `AGENTS.md` committed, case 4's allowed conversation write).

`sh _bmad-output/issues/120/repro.sh` exit code: 1

Last lines of the failing output:

```
=========================== short test summary info ============================
FAILED tests/unit/application/test_anchors_outside_a_loop.py::test_an_agent_row_outside_a_loop_is_handed_the_runs_anchor_rule
FAILED tests/unit/application/test_anchors_outside_a_loop.py::test_a_commit_outside_a_loop_parks_on_the_spec_folders_stories_file
FAILED tests/unit/application/test_anchors_outside_a_loop.py::test_a_commit_outside_a_loop_parks_on_an_agents_md
FAILED tests/unit/application/test_anchors_outside_a_loop.py::test_an_agent_outside_a_loop_that_modified_the_spec_parks
FAILED tests/unit/application/test_anchors_outside_a_loop.py::test_an_interactive_agent_outside_a_loop_parks_on_a_spec_in_the_initiative_folder
FAILED tests/unit/application/test_anchors_outside_a_loop.py::test_an_interactive_commit_outside_a_loop_parks_on_a_spec_outside_its_folder
FAILED tests/unit/application/test_anchors_outside_a_loop.py::test_an_interactive_commit_outside_a_loop_parks_on_an_agents_md
FAILED tests/unit/application/test_anchors_outside_a_loop.py::test_a_commit_parks_on_an_undeclared_anchor_staged_beside_a_declared_one
FAILED tests/unit/application/test_anchors_outside_a_loop.py::test_a_writes_declared_before_an_earlier_commit_does_not_carry_over
FAILED tests/unit/application/test_anchors_outside_a_loop.py::test_an_interactive_commit_ignores_an_agent_rows_writes
10 failed, 4 passed in 0.22s
```
