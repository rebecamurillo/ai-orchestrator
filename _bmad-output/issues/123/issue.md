---
number: 123
title: "Flaky web-client test: files-search 'a pending search is taken on mount' finds focus on body"
state: "open"
labels: ["bug", "issue-bugfix", "P3"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/123"
created_at: "2026-12-29T22:01:14Z"
updated_at: "2026-12-29T22:01:14Z"
fetched_at: "2026-12-31T21:47:07.887424Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

````text
## What happens

`web-client/tests/unit/files-search.test.tsx` › *FilesTree · the / key* › *a pending search is taken on mount: the field is focused and the flag cleared* failed once in CI with

```
AssertionError: expected <body>…</body> to be <input class="ft-search" …> // Object.is equality
```

The focus had not reached the search field when the assertion ran. The other 4 067 web-client tests passed in the same job.

## Where seen

CI `unit` job, run 52621341582 (push to `feat/116-a2-a3-decide-and-record`, 2026-12-29). That branch changes only text under `deploy/package/`, so the failure is not caused by the change. The same commit's other `unit` job and a re-run decide whether it reproduces.

## Expected

The test waits for the focus (an awaited query or `waitFor`) instead of reading `document.activeElement` once, keeping what it asserts: the field is focused and the pending flag is cleared. Hard rule 1's maintenance case for a race in the test itself applies.

## Triage, 2026-12-29

Flake in a test, P3. Ready for an `issue-bugfix` Run. Same family as #103 and #105.
````

## Comments

(no comments)
