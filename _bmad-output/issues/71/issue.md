---
number: 71
title: "Senior consult refuses any approved existing test outside the frozen set, contrary to hard rule 1: stories touching undeclared tests always park"
state: "open"
labels: ["bug", "issue-bugfix", "P2"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/71"
created_at: "2026-12-18T23:38:49Z"
updated_at: "2027-01-01T10:54:11Z"
fetched_at: "2027-01-01T10:54:30.994720Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

````text
## What happens

At a `blocked` stop, the consult senior's approval of an existing test file is refused with `approved file is not a frozen test file: <path>` whenever that test is not in the Run's frozen set (`anchors`). In practice every story that needs to revise an existing test the story did not declare parks for a human, even when the senior judges the revision justified.

## Where

`backend-api/src/orchestrator/application/steps/agent_consult_review.py`, `approval_error`:

```python
outside = bool(workdir) and not path.startswith(f"{workdir}/")
if outside or path not in anchors:
    return NOT_FROZEN.format(path=path)
```

## Conflict with the rules

Hard rule 1 (Operator revision 2026-11-02, senior unblock; AD-17): "A consult senior may approve named existing test files at a `blocked` stop ... when the story being executed requires the behaviour change". It does not restrict approval to the frozen set. The code allows only frozen test files, so the senior can never approve an existing undeclared test, which is the common case.

Per AGENTS.md, code and spine disagree here: the operator decides which one is right before a fix. Options:
1. Allow any existing test file inside the workdir (not an anchor/document), still requiring a reason, and record it as the senior's approval.
2. Keep the code and amend hard rule 1 / AD-17 to say "frozen test files only".

Reported by the ASSOB-LEAD session through CHIEF-ENG, 2026-12-19.
````

## Comments

### Comment by BeckyM-ai (COLLABORATOR), 2026-12-25T21:25:37Z

```text
Triage 2026-12-25, against main 33983a0e.

**State:** still open, less frequent since #102. `application/steps/agent_consult_review.py:115-125` refuses an approval for any path outside the frozen set (every file matching the repository's `test_globs` at the frame's first attempt); hard rule 1 says the senior may approve "named existing test files".
**Impact:** each occurrence parks a story for a person that the senior could have unblocked.
**Decision needed:** the code is stricter than hard rule 1. Recommended: an approval that names an existing test outside the frozen set is a no-op, not a refusal (such a file never triggers a `protected_path` stop anyway). Once ruled, `approval_error` is pure and this is ready for `issue-bugfix`.
**Type / priority:** defect, P2.
```

### Comment by BeckyM-ai (COLLABORATOR), 2027-01-01T10:54:09Z

```text
Decision 2027-01-01 (Operator, on the lead's recommendation): the code is wrong, hard rule 1 stands as written. This is option 1 of the issue.

**Expected**

- An approval that names an existing file inside the Run's working directory, outside the frozen set, is accepted. Nothing is exempted for it (such a file never causes a `protected_path` stop), and the senior's approval reaches the agent exactly as it does for a frozen file.
- Still refused, as today: a path outside the working directory, and a file that does not exist.
- The protection of anchors and spine documents (`SPEC.md`, `stories.yaml`, `epics.yaml`, any `AGENTS.md`, the architecture spine) is unchanged: a senior approval never covers them.
- No change to hard rule 1, to AD-17 or to any spine text.

**Seen again** on 2026-12-31, in the Run that fixed #97: the repository's registration has no `test_globs`, so the frozen set was empty. The senior approved the set-up of two existing tests, the engine refused the approval (`approved file is not a frozen test file`), and the story stopped for a person.

Ready for `issue-bugfix`.
```
