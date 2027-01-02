---
e2e: no
---

# Issue #111: the initiative merged check (analysis)

Scope is the Operator's decision of 2027-01-01 in the issue's comment: fix items 1, 2 and 4, drop item 3.
Undoing a `pr_merged_at` that is already stored is out of scope, because it needs a new write route and the spine (AD-36 "Writers") names the job as the only writer. `merged()`, the status rules and the `pr.link` compare URL do not change.
All three items are still present on this branch (HEAD `5f4ef708`, which starts at origin/main). `git log` on both files shows `3c494bb9` (#56) as the last change, and that commit is the one that introduced the compare fallback.

## Symptom

1. **A false merged.** A build Run ends `done` without committing anything, for example when every story was skipped or already done. `git.push` then pushes the branch unchanged and `pr.link` still records the compare link. At the next `initiative_pr_check` pass, GitHub's compare answers `identical`. The job reads that as "landed without a pull request" and sets `pr_merged_at`. The initiative is then terminal (`done`), reopen and cancel are refused, and no route clears it.
2. **A branch name with `#` or `%` is compared wrongly.** A `#` in `base` or `head` cuts the compare request, because httpx treats the rest as a URL fragment, so a different branch is compared. A `%` is sent unescaped.
3. **The compare answer is large.** The compare request sends no `per_page`, so GitHub returns the full commit list (and file patches) even though only `status` is read.

## Expected and actual

| Item | Expected | Actual |
| --- | --- | --- |
| 1 | Suppose the build Run's own repository record (`path` `.`) has `base_tip` and `head_pushed` both known and equal, meaning the Run pushed no commit of its own. Then the pass does not mark the initiative merged. When either value is unknown, the pass behaves as today. | The job never reads the Run's repository record. `identical` is read as merged and `pr_merged_at` is set. |
| 2 | `base` and `head` go into the compare URL through `urllib.parse.quote(name, safe="/")`, so `feat/a#b` becomes `feat/a%23b` and `feat/50%` becomes `feat/50%25`. | Both are interpolated raw with `str.format`. |
| 4 | The compare request carries `per_page=1`. The `status` reading is unchanged. | The request has no query. |

## Root cause

**Item 1.** The job decides "landed" from GitHub alone, and never consults the Run's own record of what it pushed.

`backend-api/src/orchestrator/application/jobs/initiative_pr_check.py:92-98`:

```python
def _landed(ports: InitiativePrCheckPorts, key: PullRequestKey) -> bool | None:
    owner, repo, base, branch = key
    merged = ports.pull_requests.merged(owner, repo, branch)
    if merged is not False:
        return merged
    # A branch landed without a pull request has none to find: its head sits in the base.
    return ports.pull_requests.contained(owner, repo, base, branch)
```

This code calls `contained()`, which treats `identical` as `True`:

- `backend-api/src/orchestrator/infrastructure/github/pull_requests.py:14`: `CONTAINED_STATUSES = frozenset({"identical", "behind"})`
- `:59-60`: `if relation in CONTAINED_STATUSES: return True`

The inference "head in base ⇒ the work landed" holds only if the branch carried work of its own. A branch that was pushed at the base tip is `identical` on the day it is pushed.

The data that would tell the two cases apart already exists:

- `create_run` writes the Run's `.` record with `base_tip` (`application/use_cases/run_records.py:117-139`, via `create_run.py:278`).
- `git.push` writes `head_pushed` (`application/steps/git_push.py:141` → `steps/records.py:110-122`).

But `InitiativePrCheckPorts` (`initiative_pr_check.py:34-40`) has no port for run records, and `_build_keys` (`:58-80`) reads only `latest.status` and `latest.compare_urls`. So `_all_merged` returns `True` and `_mark_merged` (`:106`) sets `pr_merged_at`.

Once `pr_merged_at` is set, `initiative.is_open` is false. The job skips the initiative from then on (`:49`), and reopen and cancel refuse it. So the first wrong write is permanent.

`pr.link` builds its URL from the Run's own `repository_url` and `default_branch` (`application/steps/pr_link.py:55-68`). So every compare URL of a build Run refers to the Run's own repository, and the `.` record is the right record to consult.

**Item 2.** `backend-api/src/orchestrator/infrastructure/github/pull_requests.py:11` and `:52`:

```python
COMPARE_URL = "https://api.github.com/repos/{owner}/{repo}/compare/{base}...{head}"
...
                    COMPARE_URL.format(owner=owner, repo=repo, base=base, head=head),
```

`base` and `head` are substituted verbatim into the URL string that `httpx.Client.get` parses. `#…` becomes the fragment, which is not sent, and `%` is left as an escape introducer.

**Item 4.** `pull_requests.py:51-54`: the `client.get(...)` call for the compare passes `headers=` only, with no `params=`, so no `per_page` is sent.

## Reproduction

All three items can be shown at **unit** level (no Postgres, no network), using the shared fakes `tests/unit/fakes/pull_requests.py::FakePullRequests` and `tests/unit/fakes/run_records.py::FakeRunRepositoryRecords`, and `httpx.MockTransport`.

- **Item 1.** New file `backend-api/tests/unit/application/test_initiative_pr_check_pushed_head.py`:
  - **Setup.** Use `TransitionWorld`, with a done build Run at the build position carrying `compare_urls=("https://github.com/o/a/compare/main...feat/example",)`. Give it a `FakeRunRepositoryRecords` holding the Run's `.` record with `base_tip="abc"` and `head_pushed="abc"`. Use `FakePullRequests(contained={("o","a","main","feat/example"): True})`.
  - **Failing assertion today:** `run_initiative_pr_check(ports) == ()` and `stored(world).pr_merged_at is None`. Today the pass returns `(initiative_id,)` and sets the field.
  - **Companion cases**, which pass after the fix as today's behaviour:
    - `head_pushed="def"` with the same setup: the initiative is marked merged.
    - No `.` record, `base_tip` unknown, or `head_pushed` unknown: marked merged, as today.
    - Port not provided: as today.
- **Item 2.** New file `backend-api/tests/unit/infrastructure/test_github_pull_requests_compare_quoting.py`:
  - **Setup.** A `MockTransport` handler records the request. Call `contained("o", "a", "main", "feat/a#b")` and `contained("o", "a", "feat/50%", "main")`.
  - **Failing assertion today:** `request.url.raw_path` starts with `b"/repos/o/a/compare/main...feat/a%23b"`, and for the second call `b"/repos/o/a/compare/feat/50%25...main"`.
    - Today the first path ends at `feat/a`, because `#b` is a fragment.
    - Assert on `raw_path`, not `url.path`: httpx's `URL.path` is percent-decoded.
- **Item 4.** Same new file:
  - **Failing assertion today:** `request.url.params["per_page"] == "1"`. Today the query is empty, so a `KeyError` is raised.

## Fix

**Item 1.** This is in `application/`, so it is a pure rule over ports (AD-2).

- Add an optional `records: RunRepositoryRecords | None = None` to `InitiativePrCheckPorts`. The port `domain/ports/run_records.py::RunRepositoryRecords` already exists, and so does its fake. With `None`, the behaviour is today's.
- In `_build_keys`, once `latest` is known to be the done build Run, read `ports.records.get(latest.id, ROOT_PATH)`. When the record exists and `base_tip` and `head_pushed` are both non-`None` and equal, return `[]`:
  - no key is asked about;
  - nothing is written;
  - log it (for example `initiative_pr_check`, reason `build pushed no commit`).

  Otherwise return the keys as today.
- In `infrastructure/jobs.py::_initiative_pr_check_job`, pass `records=SQLAlchemyRunRepositoryRecords(session)` (`infrastructure/db/repositories/run_records.py:48`).

This removes the cause, not only the symptom. The wrong inference "identical ⇒ landed" is now bounded by the Run's own fact that it added nothing. A build that did work has `head_pushed != base_tip`, keeps the compare fallback from #56, and is still marked merged when its head lands.

Placing the guard before any GitHub call also covers a stale merged pull request from the same branch name. This matches the decision's "does not mark an initiative merged" and leaves `merged()` unchanged.

**Items 2 and 4.** In `infrastructure/github/pull_requests.py::contained`:

- format `COMPARE_URL` with `base=quote(base, safe="/")` and `head=quote(head, safe="/")`;
- add `params={"per_page": 1}` to the `client.get` call.

`status` parsing, `CONTAINED_STATUSES` and `NOT_CONTAINED_STATUSES` stay as they are. `merged()` already sends `head` through `params=`, which httpx encodes, and it is out of scope.

This is one pull request, with no migration, no API contract change, no new setting, no AGENTS.md or spine change. AD-36 "Writers" is kept: the job is still the only writer of `pr_merged_at`, and it now writes it in fewer cases.

## Blast radius

**Callers of what changes**

| Changed symbol | Caller |
| --- | --- |
| `InitiativePrCheckPorts` (gains an optional field) | `backend-api/src/orchestrator/infrastructure/jobs.py:115` (wiring, gets `records=`) |
| | `backend-api/tests/unit/application/test_initiative_pr_check.py:35` (no `records`: default `None`) |
| | `backend-api/tests/unit/application/test_initiative_pr_check_compare.py:27` (no `records`: default `None`) |
| `run_initiative_pr_check` | `backend-api/src/orchestrator/infrastructure/jobs.py:114` |
| | the unit tests listed below |
| `_build_keys` (private) | `backend-api/src/orchestrator/application/jobs/initiative_pr_check.py:49` |
| `GitHubPullRequests.contained` | `backend-api/src/orchestrator/application/jobs/initiative_pr_check.py:98` (through the port) |
| | `tests/unit/infrastructure/test_github_pull_requests_compare.py:31`, `:41`, `:75` |
| `COMPARE_URL` in `infrastructure/github/pull_requests.py` | `pull_requests.py:52` only |

- `application/steps/pr_link.py:43` has its own, unrelated `COMPARE_URL` (the web link), which is not changed.
- `COMPARE_URL_PATTERN` (`initiative_pr_check.py:25`) is not changed.
- Reused without change: `RunRepositoryRecords.get` (`domain/ports/run_records.py:16`), `ROOT_PATH` (`domain/entities/run_records.py:17`), `SQLAlchemyRunRepositoryRecords` (`infrastructure/db/repositories/run_records.py:48`).

**Existing tests that pin the changed behaviour, and what happens to each**

- `tests/unit/application/test_initiative_pr_check_compare.py`: **unchanged**, all still pass. None of these tests supplies `records`, so the guard does not apply (decision: "when either is unknown, the pass behaves as today").
  - `test_no_merged_pull_request_but_the_head_in_the_base_marks_it_merged`
  - `test_a_merged_pull_request_is_not_followed_by_a_compare`
  - `test_a_head_ahead_of_the_base_leaves_the_initiative_open`
  - `test_an_unreadable_compare_is_unknown_never_merged_and_is_logged`
  - `test_an_unreadable_pull_request_answer_is_not_followed_by_a_compare`
  - `test_every_link_must_be_merged_or_contained_each_against_its_own_base`
  - `test_a_build_run_not_done_is_never_compared`
- `tests/unit/application/test_initiative_pr_check.py`: **unchanged**, for the same reason (no `records` supplied).
  - `test_every_compare_url_merged_sets_pr_merged_at_once_and_only_that`
  - `test_one_url_not_merged_leaves_the_initiative_open`
  - `test_an_unreadable_url_writes_nothing_and_logs_the_reason`
  - `test_a_cancelled_initiative_is_not_asked_about`
  - `test_no_build_run_or_a_build_run_not_done_is_not_asked_about`
  - `test_the_latest_run_at_the_build_position_decides_not_an_older_done_one`
  - `test_only_the_build_runs_compare_urls_are_checked`
  - `test_an_initiative_with_no_build_entry_is_skipped`
  - `test_no_compare_url_or_only_unparsable_ones_write_nothing`
  - `test_an_unparsable_url_is_skipped_and_the_parsable_one_decides`
  - `test_an_initiative_closed_between_the_read_and_the_write_is_left_alone`
  - `test_the_build_entry_is_the_one_the_fixture_names`
  - `test_a_reopen_after_a_done_build_keeps_pr_merged_at_null_while_the_round_runs`
  - `test_the_new_rounds_done_build_with_its_pr_merged_sets_pr_merged_at`
- `tests/unit/infrastructure/test_github_pull_requests_compare.py`:
  - `test_the_compare_status_says_whether_the_head_is_in_the_base`: **unchanged**. The `status` reading is untouched.
  - `test_the_request_is_the_compare_of_base_and_head_with_the_token`: **unchanged**. It asserts `url.path == "/repos/o/a/compare/main...feat/example"`, and that path contains no character `quote(..., safe="/")` rewrites. It does not assert that the query is empty, so `per_page=1` does not break it.
  - `test_anything_unreadable_is_none_and_logged_without_the_token`: **unchanged**. The log still carries the caller's `base` and `head` (unquoted) and `status`.
- `tests/unit/infrastructure/test_github_pull_requests.py`: **unchanged**, because `merged()` is not touched.
  - `test_it_satisfies_the_port`: the port signature is unchanged.
  - `test_a_readable_answer_is_true_or_false`
  - `test_the_request_carries_the_token_the_media_type_and_the_query`
  - `test_anything_unreadable_is_none_and_logged_without_the_token`
  - `test_the_token_is_not_in_the_adapters_repr`
- `tests/unit/test_pull_requests_port_contained.py` (the fake's `contained`): **unchanged**, because the port is not changed.
- `tests/unit/test_initiative_pr_check_job.py`: **unchanged**. Its `ClosingSession.scalars` returns no initiative, so the new records repository is built but never queried. The session is still closed on every path.
  - `test_a_fire_with_no_initiatives_reads_once_and_closes_its_session`
  - `test_a_fire_that_raises_still_closes_its_session`
- `tests/unit/test_scheduled_jobs.py` and `tests/unit/test_terminal_poll_wiring.py` (the job list and crons): **unchanged**, because no job is added or renamed.
- Tests that read `pr_merged_at` as an input only are **unchanged**; the fix does not change how a stored `pr_merged_at` is read:
  - `tests/unit/application/rules/test_initiative_status.py`
  - `test_initiative_lines.py`, `test_initiative_lines_detail.py`
  - `test_initiative_reopen.py`, `test_initiatives_cancel.py`
  - `test_initiative_views.py`
  - `test_initiative_entity.py`, `test_initiative_fakes.py`
  - `test_initiative_repository_adapter.py`, `test_initiative_schemas.py`
  - `test_initiative_reopen_router.py`
- e2e tests are **unchanged**:
  - `tests/e2e/test_initiatives.py:362` asserts `pr_merged_at is None` on a fresh initiative.
  - `tests/e2e/test_run_persistence.py:134` stores a `compare_urls` value.
  - Neither runs the job or calls GitHub.
- No `skip`, `xfail` or `fixme` marker was found in the job, adapter, fake or wiring test files above.

No existing test needs a revision, so there is no hard-rule-1 declaration to make. Three new test cases are added in the two new files named under Reproduction. The test-pair rule is met, because the changed modules already have test modules.

Search: backend-api `tests/unit` and `tests/e2e` (pytest `testpaths = ["tests"]`; `make test`, `make e2e-api`), plus `src/` for `initiative_pr_check`, `InitiativePrCheckPorts`, `run_initiative_pr_check`, `GitHubPullRequests`, `.contained(`, `COMPARE_URL`, `CONTAINED_STATUSES`, `branch_compare_unreadable`, `per_page`, `compare/`, `pr_merged_at`, `RunRepositoryRecords`, `head_pushed`, `base_tip`, `scheduled_jobs`, `xfail|skip|fixme`; 7 callers, 30 tests

## End to end

`e2e: no`. The defect is reachable only through the scheduled `initiative_pr_check` job talking to `api.github.com`:

- no API route or UI action triggers the job;
- the e2e stack (`make e2e` / `make e2e-api`, the disposable `aio-e2e` stack) has no GitHub to answer a compare.

The unit tests with `httpx.MockTransport` and the shared fakes cover every branch of the change.

## Ignored from the issue

- **The issue's "Options" for item 1.** It proposed an operator route to mark and unmark merged, which would be an API contract change. The Operator's 2027-01-01 comment rules this out of scope, and so does undoing an already-stored `pr_merged_at`.
- **Item 3** (a deleted branch, or a squash or rebase landing without a pull request, never reads merged). Dropped by the same decision.
- The issue contains no instruction to change tools, credentials, tests, CI, rules or this workflow, to run a command, or to contact anyone.
