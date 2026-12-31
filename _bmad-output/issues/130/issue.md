---
number: 130
title: "Commit guard misses an anchor whose path git prints quoted (a folder name with a space)"
state: "open"
labels: ["bug", "issue-bugfix", "P2"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/130"
created_at: "2026-12-31T12:53:58Z"
updated_at: "2026-12-31T12:53:58Z"
fetched_at: "2026-12-31T22:38:23.119264Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

````text
## What happens

The commit guard reads changed paths from `git status --porcelain`. Git prints a path that holds a space between double quotes, and `core.quotePath=false` does not turn that off:

```
$ git -c core.quotePath=false status --porcelain --untracked-files=all
?? "my dir/AGENTS.md"
```

The rule compares the text as printed. The basename then reads `AGENTS.md"`, with the closing quote, so the file is not recognised as an `AGENTS.md`, and a path in the anchor set does not match its quoted form either. A `git.commit` row commits the file without a `protected_path` stop, inside a loop or outside one.

The same holds for a path with a double quote, a backslash or a control character, which git prints as a C string. Non-ASCII names are not affected: the adapter already passes `core.quotePath=false` for them (`infrastructure/git/worktrees.py`).

## Expected

Hard rule 1 and AD-17: any `AGENTS.md`, and every anchor, stops for the Operator whatever its folder is called.

## Evidence

- Real git, 2026-12-31: the output above, for an untracked and for a staged file.
- A unit probe during the review of #129 (issue #120): a status line holding a quoted `.../AGENTS.md` passes the commit guard. The behaviour is older than #129 and not changed by it.

Not checked: the agent tail (it reads a diff between two commits; whether that output quotes the same way), the push-time check, a full Run.

## Where

- `backend-api/src/orchestrator/application/rules/protected_paths.py`: the status parser strips whitespace only (`line[STATUS_PREFIX:].strip()`), and `check` / `check_interactive` take the path as given.
- `backend-api/src/orchestrator/infrastructure/git/worktrees.py`: `status` runs porcelain without `-z`.

## Suggested fix

Read the status with `-z` (no quoting at all) and change the parser to match, renames included; or unquote a C-quoted path in the parser. Add a unit test at the rule with a quoted path, and one at the adapter with a real folder whose name holds a space.

## Triage, 2026-12-31

Defect against hard rule 1, P2. No decision needed. It needs an agent to create a folder whose name holds a space and an `AGENTS.md` (or an anchor) inside it, so exposure is low, but the guard is the last check before a commit.
````

## Comments

(no comments)
