"""`react` on both chat adapters over `httpx.MockTransport` (owner approval, 2026-12-17/18):
Mattermost `POST /api/v4/reactions` as the bot, Slack `reactions.add`. A refusal is a
`ChatError` with the token redacted; Slack's `already_reacted` is not a failure."""

from __future__ import annotations

import json

import httpx
import pytest

from orchestrator.domain.ports.chat import ChatError, ChatRateLimited, ThreadRef
from orchestrator.infrastructure.chat.mattermost import MattermostChannel
from orchestrator.infrastructure.chat.slack import SlackChannel

MM_BASE = "https://chat.example.test"
SLACK_BASE = "https://slack.example.test/api"
TOKEN = "tok-6f1c2e-secret"
ROOT = ThreadRef(id="1700000000.000100")
ME = {"id": "bot-id", "username": "bot"}


def mattermost(reaction: httpx.Response, requests: list[httpx.Request]) -> MattermostChannel:
    def respond(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        if request.url.path == "/api/v4/users/me":
            return httpx.Response(200, json=ME)
        return reaction

    client = httpx.Client(transport=httpx.MockTransport(respond))
    return MattermostChannel(MM_BASE, "ch1", TOKEN, client=client)


def slack(answer: httpx.Response, requests: list[httpx.Request]) -> SlackChannel:
    def respond(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return answer

    client = httpx.Client(transport=httpx.MockTransport(respond))
    return SlackChannel(SLACK_BASE, "C0CHAN", TOKEN, client=client)


# ── Mattermost ───────────────────────────────────────────────────────────────────────────


def test_mattermost_reacts_on_the_root_as_the_bot() -> None:
    requests: list[httpx.Request] = []
    channel = mattermost(httpx.Response(201, json={"post_id": ROOT.id}), requests)

    assert channel.react(ROOT, "white_check_mark") is None

    me, reaction = requests
    assert me.url.path == "/api/v4/users/me"
    assert (reaction.method, str(reaction.url)) == ("POST", f"{MM_BASE}/api/v4/reactions")
    assert reaction.headers["Authorization"] == f"Bearer {TOKEN}"
    assert json.loads(reaction.content) == {
        "user_id": "bot-id",
        "post_id": ROOT.id,
        "emoji_name": "white_check_mark",
    }


@pytest.mark.parametrize(
    ("status", "kind"), [(403, ChatError), (404, ChatError), (429, ChatRateLimited)]
)
def test_a_refused_mattermost_reaction_is_a_chat_error_with_the_token_redacted(
    status: int, kind: type[ChatError]
) -> None:
    refusal = httpx.Response(status, json={"message": f"no {TOKEN}"})
    channel = mattermost(refusal, [])

    with pytest.raises(kind) as caught:
        channel.react(ROOT, "white_check_mark")

    assert TOKEN not in caught.value.detail


# ── Slack ────────────────────────────────────────────────────────────────────────────────


def test_slack_adds_the_reaction_to_the_root_message() -> None:
    requests: list[httpx.Request] = []
    channel = slack(httpx.Response(200, json={"ok": True}), requests)

    assert channel.react(ROOT, "white_check_mark") is None

    (request,) = requests
    assert (request.method, request.url.path) == ("POST", "/api/reactions.add")
    assert request.headers["Authorization"] == f"Bearer {TOKEN}"
    assert json.loads(request.content) == {
        "channel": "C0CHAN",
        "timestamp": ROOT.id,
        "name": "white_check_mark",
    }


def test_slack_already_reacted_is_not_a_failure() -> None:
    channel = slack(httpx.Response(200, json={"ok": False, "error": "already_reacted"}), [])

    assert channel.react(ROOT, "white_check_mark") is None


def test_a_missing_scope_is_a_chat_error_naming_it() -> None:
    answer = {"ok": False, "error": "missing_scope", "needed": "reactions:write"}
    channel = slack(httpx.Response(200, json=answer), [])

    with pytest.raises(ChatError) as caught:
        channel.react(ROOT, "white_check_mark")

    assert caught.value.detail == "reactions.add: missing_scope (needed: reactions:write)"


def test_a_rate_limited_slack_reaction_is_chat_rate_limited() -> None:
    channel = slack(httpx.Response(200, json={"ok": False, "error": "ratelimited"}), [])

    with pytest.raises(ChatRateLimited):
        channel.react(ROOT, "white_check_mark")


def test_a_slack_refusal_never_carries_the_token() -> None:
    channel = slack(httpx.Response(500, text=f"boom {TOKEN}"), [])

    with pytest.raises(ChatError) as caught:
        channel.react(ROOT, "white_check_mark")

    assert TOKEN not in caught.value.detail


def test_slack_identity_is_not_read_for_a_reaction() -> None:
    requests: list[httpx.Request] = []
    channel = slack(httpx.Response(200, json={"ok": True}), requests)

    channel.react(ROOT, "white_check_mark")

    assert [r.url.path for r in requests] == ["/api/reactions.add"]
