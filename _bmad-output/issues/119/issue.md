---
number: 119
title: "Preflight says 'missing required fields' without naming the field"
state: "open"
labels: ["bug", "issue-bugfix", "P3"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/119"
created_at: "2026-12-29T20:41:59Z"
updated_at: "2026-12-29T20:41:59Z"
fetched_at: "2027-01-01T00:13:22.984456Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
## What happens

`POST /api/v1/runs/preflight` with a request that lacks one of the fields a plan needs answers the *what will run* line as `skip · missing required fields`, with `start_allowed: false`, `plan_error: null` and `rows: null`. The line does not say which field is missing.

Seen on 1.0.0-beta.16: a preflight of `issue-bugfix` sent `template_name` without `template_version`, with every template input present. Every other line read `ok`, so the request looked complete and the template looked broken. Adding `"template_version": 1` gave `start_allowed: true` and 21 rows.

## Where

- `application/use_cases/preflight.py`: no plan is built, and no error is set, when the template name or version, the project, the repository or the base branch is missing (`_resolve_tree`, `_run_inputs`).
- `application/preflight/checks.py`, `what_will_run_line`: prints the fixed sentence.

## Expected

The line names what is missing, for example `skip · missing: template_version`, listing each of `template_name`, `template_version`, `project_id`, `repository_id`, `base_branch` that the request did not carry (or that did not resolve). Nothing else about preflight changes: a missing field stays a `skip`, not a 422.

## Triage, 2026-12-29

Small defect, P3. Ready for an `issue-bugfix` Run.
```

## Comments

(no comments)
