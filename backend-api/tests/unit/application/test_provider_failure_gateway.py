"""`rules/provider_failure.py`'s gateway half (issue #89 A4, 2026-12-23): a 5xx answer or a
refused connection, in the result object or the log's tail, is named `gateway unreachable`;
a credit failure, a reset connection and the agent's own prose are not."""

from __future__ import annotations

import json

import pytest

from orchestrator.application.rules.harness_failure import GATEWAY_UNREACHABLE, MAX_MESSAGE
from orchestrator.application.rules.provider_failure import (
    LOG_LINES,
    from_raw,
    unreachable_from_log,
    unreachable_from_raw,
)

BAD_GATEWAY = "API Error: 502 <html><head><title>502 Bad Gateway</title></head></html>"


def reason(message: str) -> str:
    return GATEWAY_UNREACHABLE.format(message=message)


@pytest.mark.parametrize(
    "text",
    [
        "API Error: 502 Bad Gateway",
        "API Error: 503 upstream connect error",
        "API Error: 504 Gateway Timeout",
        "API Error: 500 Internal server error",
        "API Error: Connection refused",
        "connect ECONNREFUSED 127.0.0.1:4000",
        "Request failed with status code 503",
        "Service Unavailable",
        "Unable to connect to API (ConnectionRefused)",
    ],
)
def test_the_claude_cli_5xx_and_refused_wordings_are_an_unreachable_gateway(text: str) -> None:
    assert unreachable_from_raw({"type": "result", "is_error": True, "result": text}) == reason(
        text
    )


def test_the_html_body_of_a_proxy_answer_is_kept_collapsed() -> None:
    found = unreachable_from_raw({"is_error": True, "result": BAD_GATEWAY})

    assert found == reason(BAD_GATEWAY)


def test_the_gateway_wordings_are_not_provider_errors() -> None:
    assert from_raw({"is_error": True, "result": "API Error: 502 Bad Gateway"}) is None


@pytest.mark.parametrize(
    "text",
    [
        "API Error: connection reset",
        "API Error: 402 Insufficient credits",
        "Error at parser.py:5030",
        "OTLP exporter: connection refused",
    ],
)
def test_other_failures_are_not_an_unreachable_gateway(text: str) -> None:
    assert unreachable_from_raw({"is_error": True, "result": text}) is None


def test_only_what_the_harness_called_an_error_counts() -> None:
    assert unreachable_from_raw({"is_error": False, "result": "API Error: 502"}) is None
    assert unreachable_from_raw({"type": "assistant", "message": "HTTP 503 handling"}) is None
    assert unreachable_from_raw(None) is None


def test_a_bare_5xx_status_beside_a_message_names_the_status() -> None:
    raw = {"type": "error", "error": {"data": {"message": "upstream failed", "statusCode": 503}}}

    assert unreachable_from_raw(raw) == reason("HTTP 503: upstream failed")
    assert from_raw(raw) is None


def test_a_5xx_status_whose_message_already_says_it_is_not_prefixed() -> None:
    raw = {"type": "error", "error": {"data": {"message": "Bad gateway", "statusCode": 502}}}

    assert unreachable_from_raw(raw) == reason("Bad gateway")


def test_a_status_outside_5xx_adds_nothing() -> None:
    raw = {"type": "error", "error": {"data": {"message": "Not found", "statusCode": 404}}}

    assert unreachable_from_raw(raw) is None


def test_the_message_is_bounded_like_the_gateway_rule() -> None:
    found = unreachable_from_raw({"is_error": True, "result": "API Error: 503 " + "x " * 400})

    assert found is not None
    message = found.removeprefix("gateway unreachable: ")
    assert len(message) == MAX_MESSAGE
    assert message.endswith("…")


def test_the_log_tail_names_the_newest_gateway_failure() -> None:
    lines = [
        json.dumps({"type": "system", "subtype": "init"}),
        json.dumps(
            {"type": "result", "is_error": True, "result": "API Error: 504 Gateway Timeout"}
        ),
    ]

    assert unreachable_from_log(lines) == reason("API Error: 504 Gateway Timeout")


def test_a_plain_error_line_in_the_log_is_read_and_prose_is_not() -> None:
    assert unreachable_from_log(["Error: connect ECONNREFUSED 10.0.0.2:4000"]) == reason(
        "Error: connect ECONNREFUSED 10.0.0.2:4000"
    )
    assert unreachable_from_log(["the 503 page now has a retry button"]) is None


def test_only_the_last_lines_of_the_log_are_examined() -> None:
    assert unreachable_from_log(["Error: 502 Bad Gateway"] + ["ok"] * LOG_LINES) is None
