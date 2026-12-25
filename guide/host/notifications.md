---
title: Notifications
kind: page
audience: host
---

Local agent on the host or the user only.

# Notifications

Set `NOTIFY_WEBHOOK_URL` in `.env` to be told when a Run needs you or ends. One POST is sent each time a Run enters `needs_you`, `done`, `failed` or `cancelled`; blank (the default) sends nothing. Delivery is best-effort: a webhook that is down is logged as `notify_failed` and never fails the Run.

- `NOTIFY_WEBHOOK_FORMAT=json` posts the structured event (run, project, repository, template, status, park kind, reason, step path, attempt, spend, time). `slack` posts a one-line `{"text": ...}` that Slack and Mattermost incoming webhooks accept.
- `NOTIFY_WEBHOOK_SECRET`, when set, adds `X-Orchestrator-Signature: sha256=<hex HMAC-SHA256 of the request body>` so the receiver can check the sender.
- `PUBLIC_BASE_URL` (for example `https://orchestrator.example.com`) adds a link to the Run; blank leaves it out.

## Project chat channel

A Project can also have its own Slack or Mattermost channel, set on the Project, served by the `chat_poll` job every `CHAT_POLL_SECONDS`. In that channel the bot:

- opens one thread per stop, naming the Initiative, the branch, the epic, the story and the row, and reads allowed replies that mention it;
- posts one `Build started` line when an initiative's build Run starts (initiative, project / repository, branch, epic and story counts, Run link);
- closes the thread when the stop ends, with a closing line that says how it ended and, when work resumed, where it runs again, then puts ✅ on the thread's first post. A reaction that fails is logged and not retried; the thread is closed anyway.

The channel carries park threads and the `Build started` line only: done, failed and cancelled notices come from the instance webhook, `NOTIFY_WEBHOOK_URL` above.

What the bot needs:

- **Slack**: an internal app installed in the workspace and invited to the channel, with the bot scopes `chat:write`, `channels:history`, `channels:read` and `reactions:write` (`groups:history` and `groups:read` for a private channel). Without `reactions:write` everything works except the ✅.
- **Mattermost**: a bot account that is a member of the channel, allowed to post and to add reactions.
