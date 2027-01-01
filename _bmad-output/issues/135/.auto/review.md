---
status: done
---

## Auto Run Result

Status: done

Checks:
1. Root cause: removed at the sites ANALYSIS.md names. `ls-remote` now uses `--exit-code` through `_run` (`origin_holds`, `infrastructure/git/catch_up.py`), so only exit 2 reads as "not held"; used by `sync`, `merge`, `catch_up`. The adapter records `diverged` (via `merge-base --is-ancestor`) and `unmerged_paths` (+ copied `timeout_seconds`) on `GitError`; the four executors branch on those facts. No special case for the test inputs.
2. Reproduction: production change set aside (src diff + new `git_error.py`), `repro.sh` → 10 failed, 2 passed (assertion failures; the 2 passing are exit-2 controls); restored → 12 passed. Tree left as found (`git status --short` identical).
3. Unrelated changes: none. Every hunk serves the fix or a declared test revision; no dependency, CI or config change.
4. Existing tests: the five revisions are exactly the ones ANALYSIS.md "Revised" declares, each cites issue #135 and the 2027-01-01 decision; original assertions kept, fixtures given the new fact; the old plain-error behaviour is replaced by stronger assertions in the new test file.
5. Rules: layering holds (import-linter green); `GitError` stays in `domain`; test pair `test_git_error_causes.py` for `git_error.py`; comments state constraints (size cap, exit-code meaning); fake token is the repository's existing redaction fixture.
6. Edge cases: exit 2 vs other exits, timeout precedence, timeout with unmerged paths, fetch-after-successful-ls-remote, ff refusal that is not a divergence are all covered. Nits left as they are: `last_line("")` yields a reason with an empty quote (git always prints on failure); a timed-out `merge-base` probe would replace the original non-timeout error with a timeout error; `git_merge.py` docstring still says "Four outcomes" with the misconfigured case added inside the conflict bullet.
7. `git diff 243e44fe9`: touches only backend-api src and the five declared unit tests plus a new test file; no conftest, fixture, runner config, skip or xfail change. repro.sh and repro-files.txt unchanged.

Fixed in place: nothing (no finding within the defect required a change).

Commands: `sh _bmad-output/issues/135/repro.sh` 12 passed; `make lint` exit 0; `make test` exit 0 (backend 16492 passed, 2 skipped, 100 % domain+application; web-client 4083; dashboard 929).
