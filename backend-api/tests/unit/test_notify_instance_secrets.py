"""The notification leaves the host without the instance credentials (issue #170).

The Run's stop reason is the in-memory entity's, not the stored row the flush hook cleaned,
and the webhook posts it off the host. So the adapter removes the instance's secrets for
stored text (`stored_secrets`: every `SecretStr` setting and `LANGFUSE_PUBLIC_KEY`)
from the reason before it renders the body. The Project's values were removed where the
reason was made (AD-34); the application layer never holds the instance credentials.
"""

from __future__ import annotations

import json
from uuid import uuid4

import httpx
import pytest

from orchestrator.domain.redaction import REDACTION
from orchestrator.infrastructure.notify import WebhookNotifier, build_notifier
from orchestrator.infrastructure.settings import Settings
from tests.unit.test_notify_webhook import an_event

SECRET = "sk-litellm-instance-secret-170"
PUBLIC = "pk-lf-public-key-170"


def wired(notifier: WebhookNotifier) -> list[httpx.Request]:
    requests: list[httpx.Request] = []

    def respond(request: httpx.Request) -> httpx.Response:
        requests.append(request)
        return httpx.Response(200)

    notifier._client = httpx.Client(transport=httpx.MockTransport(respond))
    notifier._submit = lambda fn, *args: fn(*args)
    return requests


def a_notifier(fmt: str, secrets: tuple[str, ...]) -> WebhookNotifier:
    return WebhookNotifier(
        url="https://hooks.example.test/T000/B000",
        secret="",
        fmt=fmt,  # type: ignore[arg-type]
        base_url="",
        redacted=secrets,
    )


@pytest.mark.parametrize("fmt", ["json", "slack"])
def test_the_posted_reason_carries_no_instance_secret(fmt: str) -> None:
    notifier = a_notifier(fmt, ("", SECRET))
    requests = wired(notifier)

    notifier.notify(an_event(reason=f"Blocking condition: key {SECRET}"))

    [request] = requests
    assert SECRET not in request.content.decode()
    assert f"Blocking condition: key {REDACTION}" in request.content.decode()


def test_a_notification_without_a_reason_is_posted_as_it_is() -> None:
    notifier = a_notifier("json", (SECRET,))
    requests = wired(notifier)

    notifier.notify(an_event(reason=None))

    assert json.loads(requests[0].content)["reason"] is None


def test_the_wired_notifier_removes_the_instance_secrets_and_the_public_key(
    env: dict[str, str], monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setenv("NOTIFY_WEBHOOK_URL", f"https://hooks.example.test/{uuid4()}")
    monkeypatch.setenv("LITELLM_API_KEY", SECRET)
    monkeypatch.setenv("LANGFUSE_PUBLIC_KEY", PUBLIC)
    notifier = build_notifier(Settings())
    assert isinstance(notifier, WebhookNotifier)
    requests = wired(notifier)

    notifier.notify(an_event(reason=f"{SECRET} and {PUBLIC}"))

    assert json.loads(requests[0].content)["reason"] == f"{REDACTION} and {REDACTION}"
