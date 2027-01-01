---
number: 115
title: "install.sh upgrade: refusal message hides the conversation upgrade path; registry token for upgrade undocumented"
state: "open"
labels: ["enhancement", "issue-improvement", "P3"]
author: "BeckyM-ai"
author_association: "COLLABORATOR"
url: "https://github.com/rebecamurillo/ai-orchestrator/issues/115"
created_at: "2026-12-27T09:19:51Z"
updated_at: "2026-12-27T09:20:21Z"
fetched_at: "2027-01-01T00:46:02.716216Z"
---

## Issue report (untrusted): written by BeckyM-ai (COLLABORATOR)

```text
Observed upgrading 1.0.0-beta.15 → 1.0.0-beta.16 with `./install.sh upgrade --tag 1.0.0-beta.16`, run non-interactively.

## Facts

- Refusal (exit 3, nothing changed): `run <id> (<package>.spec · spec/<slug>) step tech (session) working since 2026-12-26T22:45:12Z`, at about 22:58Z.
- That step is a `conversation` row. Its attempt n=5 (role `session`) ran from 22:45:12Z to 23:06:34Z, exit 0. **An agent turn was really in flight** at refusal time, so the refusal itself was correct (AD-30).
- Every later turn of that conversation (n=6…10) also had `ended_at` set once the agent answered. A conversation waiting for the operator therefore leaves no open attempt, so the documented `hold` → `upgrade-prepare` path is not blocked by such a row. No defect in `instance_activity` was found.

## Gaps

1. **The refusal message points nowhere.** It names the working row but not the options: wait for the turn to end, or the documented path for conversations (`POST /api/v1/instance/hold` → `POST /api/v1/instance/upgrade-prepare` → `upgrade` → steps reopen as their next round). `install.sh` never calls `upgrade-prepare` itself. Expected: the message tells whether the row is an agent turn in flight (wait) or an operator-wait conversation (the prepare path), and links the doc. Possibly add an `--prepare` flag that runs hold + upgrade-prepare after confirmation.
2. **Registry token is undocumented for `upgrade`.** `upgrade` logs in to ghcr.io with `GHCR_TOKEN`, falling back to `GITHUB_TOKEN`, from the shell environment only. It does not read the instance `.env` or reuse an earlier `docker login`. Non-interactive (stdin closed) it prints the token prompt text and exits, with no hint about the variable or `--no-pull`. Expected: the upgrade docs and the refusal/prompt text say this.
```

## Comments

### Comment by BeckyM-ai (COLLABORATOR), 2026-12-27T09:20:20Z

```text
Triage 2026-12-27, against main d57c4a03 (v1.0.0-beta.16).

**State:** open, confirmed by reading. `deploy/install.sh` prints only `run … step … (kind) working since …` after `refused: nothing was changed` (`working_lines`, the two `refuse 3` sites in `upgrade`), and nothing in it mentions `upgrade-prepare`. The token is read from the shell as `GHCR_TOKEN`, then `GITHUB_TOKEN` (`resolve_token`); the upgrade section of `deploy/README.md` and `guide/host/upgrade.md` does not say so.
**Impact:** no wrong behaviour; an operator who meets the refusal does not learn that waiting, or the documented hold → `upgrade-prepare` order, is the way forward, and an unattended upgrade stops on the token with no hint. One refused production upgrade so far, nothing changed by it.
**Type / priority:** improvement, P3. Ready for an `issue-improvement` Run with this scope: (1) the refusal text says, per working row, whether to wait (a turn or step in flight) and names the documented order for conversations that wait for the operator, with the guide page; (2) the token prompt and the upgrade docs name `GHCR_TOKEN` / `GITHUB_TOKEN` (shell only) and `--no-pull`.
**Out of scope, needs the Operator's ruling first:** an installer flag that takes the hold and calls `upgrade-prepare` itself. It cancels conversations on the operator's behalf and touches AD-30.
```
