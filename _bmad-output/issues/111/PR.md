# fix: a build that pushed no commit was marked merged; compare branch names unquoted (#111)

## Defect

1. A build Run that ended `done` without committing anything (every story skipped or already done) pushed its branch unchanged at the base tip. At the next `initiative_pr_check` pass, GitHub's compare answered `identical`. The job read that as "landed without a pull request" and set `pr_merged_at`. The initiative became terminal (`done`), reopen and cancel were refused, and no route cleared it.
2. A `#` in a base or head branch name cut the compare request, because httpx read the rest as a URL fragment, so a different branch was compared. A `%` was sent unescaped.
3. The compare request sent no `per_page`, so GitHub returned the full commit list and file patches, although only `status` is read.

Scope follows the Operator's decision of 2027-01-01 on the issue: items 1, 2 and 4 of the report are fixed and item 3 is dropped. Undoing a `pr_merged_at` that is already stored is out of scope.

## Root cause

- **Item 1.** `backend-api/src/orchestrator/application/jobs/initiative_pr_check.py:92-98` (`_landed`, line numbers on origin/main) falls back to `contained()`, which reads `identical` as contained (`infrastructure/github/pull_requests.py:14`, `:59-60`). "Head in base" means "the work landed" only when the branch carried commits of its own. The job never read the Run's own repository record, which already holds `base_tip` (written by `create_run`) and `head_pushed` (written by `git.push`). `InitiativePrCheckPorts` had no port for it.
- **Item 2.** `infrastructure/github/pull_requests.py:11` and `:52`: `base` and `head` went into `COMPARE_URL` through `str.format`, verbatim.
- **Item 4.** `infrastructure/github/pull_requests.py:51-54`: the compare `client.get` passed no `params`.

## Fix

- `application/jobs/initiative_pr_check.py`: `InitiativePrCheckPorts` gains an optional `records: RunRepositoryRecords | None = None`. Once the latest build Run is known to be `done`, `_build_keys` reads its `.` record. When `base_tip` and `head_pushed` are both known and equal, it returns no key: GitHub is not asked, nothing is written, and `initiative_pr_check` is logged with reason `build pushed no commit`. When the record is missing, either value is unknown, or no port is given, the pass behaves as before.
- `infrastructure/jobs.py`: the scheduled job passes `records=SQLAlchemyRunRepositoryRecords(session)` on the job's own session.
- `infrastructure/github/pull_requests.py`: `contained` formats the compare URL with `quote(base, safe="/")` and `quote(head, safe="/")`, and sends `params={"per_page": 1}`. The `status` reading, `merged()` and the `pr.link` compare URL are unchanged.

There is no migration, no API contract change and no new setting.

## Tests

- Reproduction: `_bmad-output/issues/111/repro.sh` runs two new files.
  - `backend-api/tests/unit/application/test_initiative_pr_check_pushed_head.py`:
    - `base_tip == head_pushed` leaves `pr_merged_at` null, and the pass returns `()`.
    - A different `head_pushed` is still marked merged.
    - An unknown `base_tip`, an unknown `head_pushed`, or no `.` record is still marked merged.
    - No records port is still marked merged.
  - `backend-api/tests/unit/infrastructure/test_github_pull_requests_compare_quoting.py`:
    - `feat/a#b` and `feat/50%` reach the transport as `feat/a%23b` and `feat/50%25` (asserted on `raw_path`).
    - The request carries `per_page=1`.
- With the three production files reverted: 4 failed, 3 passed. The four failures are the pushed-no-commit case, both quoting cases and the `per_page` case. With the fix: 7 passed.
- No existing test was changed.
- `make lint`: exit 0.
- `make test`: exit 0. Backend: 16575 passed, 2 skipped. web-client: 4083 passed. dashboard: 929 passed.
- No end-to-end case was added (`e2e: no`). The job is reached only by the scheduler talking to `api.github.com`, and the e2e stack has no GitHub.

## Not verified

- Neither the job nor the quoted URL was run against the real `api.github.com`. In particular, it was not checked that GitHub accepts `%23` and `%25` in a compare path and that `per_page=1` leaves `status` unchanged.
- `SQLAlchemyRunRepositoryRecords.get` inside the scheduled job was not run against Postgres. The job's unit test returns no initiative, so the repository is built but never queried.
- One case the fix does not cover: a build that pushed no commit of its own, but whose push moved the branch to a newer base tip (for example a `git.push` retry with `sync_first` after the base advanced). It has `head_pushed != base_tip`, and it can still be read as merged.
- A `pr_merged_at` already stored by the old behaviour stays set. This is out of scope by the Operator's decision.
