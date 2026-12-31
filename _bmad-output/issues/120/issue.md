---
number: 120
title: "Anchors are not protected for agent and git.commit rows outside a loop"
state: "open"
labels: ["bug", "issue-bugfix", "P2"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/120"
created_at: "2026-12-29T20:44:31Z"
updated_at: "2026-12-31T07:47:00Z"
fetched_at: "2026-12-31T07:47:31.522710Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
## What happens

An `agent` row that sits outside any loop gets no anchor check for `SPEC.md`, `stories.yaml` or `epics.yaml`: it can change them and no `protected_path` stop follows. A `git.commit` row outside a loop checks nothing at all, not even an `AGENTS.md`. Both hold for interactive and non-interactive Runs.

Hard rule 1 and AD-17 say the opposite: anchors are read-only for agents; in an interactive Run only a `conversation` row may write the anchors its `writes` declares inside its initiative folder, and "every other anchor, every `AGENTS.md`, every test file and every path outside that folder still stops for the Operator".

Rows this covers today: the spec gate row and its `commit-gate` in the default package's spec template, and every agent row of a template with no loop (`issue-bugfix`, `issue-improvement`, `repo-init`).

No Run is known to have written an anchor this way. Found by reading during #116, then confirmed by a unit test.

## Where

- `application/templates/rows.py` (~247): a row outside a loop has `frame=None`.
- `application/use_cases/walk_context.py:110-113`: the anchor set and the protected-path rule are bound only when the row has a frame; otherwise `protected_paths` stays `None`.
- `application/steps/context.py:150`: Run-level anchors default to empty.
- `application/steps/agent_tail.py:251-281` (`protected`): with no frame anchors it flags only a path whose basename is `AGENTS.md`.
- `application/steps/git_commit.py:217-219`: with `protected_paths=None` it flags nothing.
- `application/steps/git_push.py:123-124` (read, not tested): the push-time anchor check runs only for a push to the default branch of an initiative Run, so a spec Run pushing `spec/{slug}` is not covered.

## Evidence

A scratch unit test on `main` at 76b27d63 drove `walk_context.context`, `agent_tail.protected` and `GitCommitExecutor.execute` with the shared fakes, for a changed `initiatives/demo/{stories.yaml, SPEC.md, epics.yaml, sub/AGENTS.md}`, on both lanes. 14 passed, 14 failed:

| Case | Result |
|---|---|
| agent row in a loop, four paths, both lanes | stops (8 of 8) |
| `git.commit` in a loop, four paths | stops (4 of 4) |
| agent row outside a loop, `AGENTS.md`, both lanes | stops (2 of 2) |
| agent row outside a loop, `stories.yaml` / `SPEC.md` / `epics.yaml`, both lanes | **no stop** (6 of 6) |
| `git.commit` outside a loop, four paths, both lanes | **no stop** (8 of 8) |

Not exercised: the walker, the harness, `git.push`, real git.

## Also seen

- `agent_tail.protected` uses the plain check, not the interactive one, so inside a loop the interactive lane is not treated differently at the agent tail. The interactive check runs only at the commit guard, at a conversation's close and in `git_merge_edits`.
- The frozen test set (`test_globs`) is also taken per frame. Whether an existing test is frozen for a row outside a loop was not tested; the guide page `workflows/issues` says such an edit parks `protected_path`.

## Triage, 2026-12-29

Defect against hard rule 1 and AD-17, P2. `needs-decision` because the fix has a choice in it:

- **Recommended:** bind the anchor rule for rows outside a loop as well. In an interactive Run the anchors are those of the initiative folder; a `git.commit` row applies the same rule. The issue templates keep working because their agents write in `issue_folder`, which is not a spec folder (the template says so); a test on a fixture template must show that.
- **Alternative:** amend the spine and hard rule 1 to say the rule applies inside a loop only. That would leave the spec gate row free to write anchors, which #116 item A1 originally asked for; PR #117 does not rely on it.
```

## Comments

### Comment by BeckyM-ai (COLLABORATOR), 2026-12-31T07:46:58Z

```text
## Decision, 2026-12-31

The owner chose the recommended option: the anchor rule is bound for rows outside a loop as well. The spine and hard rule 1 stay as written.

What the fix must hold:

- An `agent` row outside a loop stops `protected_path` when it changes `SPEC.md`, `stories.yaml`, `epics.yaml` or any `AGENTS.md`; a `git.commit` row outside a loop applies the same rule.
- In an interactive Run a `conversation` row still writes the anchors its `writes` declares inside its initiative folder, and nothing else (AD-17). The spec template's rows keep working.
- The issue templates keep working: their agents write in `issue_folder`, which is not a spec folder. A test on a fixture template shows it; no test reads a shipped template.
- The gate row of a spec Run writes `gate-result.md` only; that file is not an anchor.

Left for a separate decision, not part of this fix: the push-time check for a spec Run's branch, and whether the frozen test set (`test_globs`) applies outside a loop.

Label moved from `needs-decision` to `issue-bugfix`.
```
