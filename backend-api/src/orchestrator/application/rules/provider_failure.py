"""CAP-5: a provider credit or rate failure reaches the Operator under its real cause.

An attempt that fails after real work has output tokens, so `harness_failure.gateway_unreachable`
declines it and routing would name only the exit code. The harness's result object, or the
last lines of its log when the object lacks it, hold what the provider said; this reads it.
Classification is here and nowhere else (AD-10): adapters hand the object over untouched.

**Only an attempt that failed is read, and only what the harness marked as an error.** A
`result` or `errors` list counts when `is_error` is `true`; an `error` or `message` field
counts only on an `error` or `turn.failed` event, so a retried request (`api_retry` carries
`error`) is no failure. A plain log line must also say `error`, and JSON after a prefix is an
event only when it has a `type`. The agent's own prose, which may discuss rate limits at
length, is never a failure.

**The message is bounded and scrubbed before it is a park reason.** `result` text bypasses the
log reader's own scrub, so credentials are redacted here (hard rule 5): names carry any prefix,
values may be quoted, and `Bearer` and `Basic` schemes are covered. Read at most `LOG_LINES`
lines of `MAX_LINE` characters, redact, then cut to the gateway rule's `MAX_MESSAGE`; redaction
comes first so a cut can never leave half a key. The texts a caller hands in as `redacted`
(the Run's Project values, issue #157) are removed first of all, before any cut.

**A gateway that answered 5xx or refused the connection is named apart** (issue #89 A4,
2026-12-23). `unreachable_from_raw` and `unreachable_from_log` read the same events by the
same rules, and name what they find `harness_failure.GATEWAY_UNREACHABLE` rather than
`provider error`: the claude CLI writes `API Error: 502 …` or `connect ECONNREFUSED …` when
the LiteLLM gateway or the provider behind it is down, and that is the gateway rule's stop even
after real work. A reset connection is not one of them; it stays the exit code's.
"""

from __future__ import annotations

import json
import re
from collections.abc import Iterable, Mapping, Sequence
from typing import Any

from orchestrator.application.rules.harness_failure import GATEWAY_UNREACHABLE, MAX_MESSAGE
from orchestrator.domain.redaction import redact_all

PROVIDER_ERROR = "provider error: {message}"
#: Lines of the log tail examined, and the longest line worth parsing; a longer one is tool
#: output, not a provider's error.
LOG_LINES = 40
MAX_LINE = 8000
#: Characters of one message examined for a marker.
MAX_SCAN = 4000

CREDIT_STATUS = (402, 429)
ERROR_EVENTS = ("error", "turn.failed")
REDACTED = "[redacted]"

_MARKER = re.compile(
    r"\b(?:status(?:[_ ]?code)?|http|error)[\"']?[\s:=(]{0,3}(?:402|429)\b"
    r"|insufficient[ _](?:credits?|funds|quota|balance)"
    r"|out of credits|no credits|credits? (?:exhausted|balance)"
    r"|rate[ _-]?limit|too many requests|payment required"
    r"|exceeded your (?:current )?quota|quota (?:has been )?exceeded"
    r"|budget (?:has been )?exceeded|usage limit|spend limit|hit your (?:\w+ ){0,2}limit",
    re.IGNORECASE,
)
#: A 5xx answer or a refused connection: the gateway, or the provider behind it, is down.
_GATEWAY = re.compile(
    r"\b(?:status(?:[_ ]?code)?|http|error)[\"']?[\s:=(]{0,3}5\d\d\b"
    r"|connection refused|econnrefused|bad gateway|service unavailable|gateway time-?out"
    r"|unable to connect to (?:the )?api",
    re.IGNORECASE,
)
GATEWAY_STATUS = range(500, 600)
#: Telemetry exporters report the same HTTP statuses; they are not the provider's.
_NOISE = re.compile(r"otlp|opentelemetry|exporter|langfuse", re.IGNORECASE)
_ERROR_WORD = re.compile(r"error", re.IGNORECASE)
_SECRET = re.compile(
    r"\b(?:sk|pk|rk)-[A-Za-z0-9_\-]{8,}"
    r"|\b(?:gh[pousr]_|github_pat_)[A-Za-z0-9_]{16,}"
    r"|\bxox[abprs]-[A-Za-z0-9\-]{8,}"
    r"|\bAKIA[0-9A-Z]{12,}"
    r"|(?i:\bBearer\s+)[^\s\"',}]+"
    r"|(?i:[A-Za-z0-9_\-]*(?:api[_-]?key|token|secret|passw(?:or)?d|authorization))"
    r"[\"']?\s*[:=]\s*[\"']?(?i:(?:Bearer|Basic)\s+)?[^\s\"',}]+"
    r"|\b[A-Za-z0-9_\-]{32,}\b"
)


def from_raw(raw: Mapping[str, Any] | None, redacted: Iterable[str] = ()) -> str | None:
    """The park reason when the harness's result object reports a credit or rate failure."""
    return _from_raw(raw, _MARKER, PROVIDER_ERROR, redacted)


def from_log(lines: Sequence[str], redacted: Iterable[str] = ()) -> str | None:
    """The park reason from the newest line of the log's tail that reports one."""
    return _from_log(lines, _MARKER, PROVIDER_ERROR, redacted)


def unreachable_from_raw(raw: Mapping[str, Any] | None, redacted: Iterable[str] = ()) -> str | None:
    """`gateway unreachable: …` when the result object reports a 5xx or a refused connection."""
    return _from_raw(raw, _GATEWAY, GATEWAY_UNREACHABLE, redacted)


def unreachable_from_log(lines: Sequence[str], redacted: Iterable[str] = ()) -> str | None:
    """The same, from the newest line of the log's tail that reports one."""
    return _from_log(lines, _GATEWAY, GATEWAY_UNREACHABLE, redacted)


def _from_raw(
    raw: Mapping[str, Any] | None, marker: re.Pattern[str], template: str, redacted: Iterable[str]
) -> str | None:
    if not isinstance(raw, Mapping):
        return None
    text = _error_text(raw)
    if text is None or not _reports(text, marker):
        return None
    return _reason(text, template, redacted)


def _from_log(
    lines: Sequence[str], marker: re.Pattern[str], template: str, redacted: Iterable[str]
) -> str | None:
    for line in reversed(lines[-LOG_LINES:]):
        text = _log_text(line.strip(), marker)
        if text is not None:
            return _reason(text, template, redacted)
    return None


def _reports(text: str, marker: re.Pattern[str]) -> bool:
    scanned = text[:MAX_SCAN]
    return marker.search(scanned) is not None and _NOISE.search(scanned) is None


def _log_text(line: str, marker: re.Pattern[str]) -> str | None:
    if not line or len(line) > MAX_LINE:
        return None
    event = _event_in(line)
    if event is not None:
        text = _error_text(event)
        return text if text is not None and _reports(text, marker) else None
    return line if _ERROR_WORD.search(line) and _reports(line, marker) else None


def _event_in(line: str) -> Mapping[str, Any] | None:
    """The JSON event a line carries: the whole line, or what follows a prefix when that is
    an object with a `type`."""
    start = line.find("{")
    if start < 0:
        return None
    try:
        parsed = json.loads(line[start:])
    except ValueError, RecursionError:
        return None
    if isinstance(parsed, dict) and (start == 0 or "type" in parsed):
        return parsed
    return None


def _error_text(event: Mapping[str, Any]) -> str | None:
    """What a harness event says went wrong, or `None` when it reports no error."""
    if event.get("is_error") is True:
        return _failed_result(event)
    if event.get("type") not in ERROR_EVENTS:
        return None
    error = event.get("error")
    if isinstance(error, str):
        return error
    if isinstance(error, Mapping):
        return _from_error_object(error)
    message = event.get("message")
    return message if isinstance(message, str) else None


def _failed_result(event: Mapping[str, Any]) -> str | None:
    result = event.get("result")
    if isinstance(result, str):
        return result
    errors = event.get("errors")
    texts = [each for each in errors if isinstance(each, str)] if isinstance(errors, list) else []
    return " ".join(texts) or None


def _from_error_object(error: Mapping[str, Any]) -> str | None:
    """`{message}` or `{data: {message, statusCode}}`; a bare 402, 429 or 5xx is named when
    the message itself does not say what it was."""
    data = error.get("data")
    source = data if isinstance(data, Mapping) else error
    message = source.get("message")
    if not isinstance(message, str):
        return None
    status = source.get("statusCode")
    if status in CREDIT_STATUS and not _reports(message, _MARKER):
        return f"HTTP {status}: {message}"
    if isinstance(status, int) and status in GATEWAY_STATUS and not _reports(message, _GATEWAY):
        return f"HTTP {status}: {message}"
    return message


def _reason(text: str, template: str, redacted: Iterable[str]) -> str:
    collapsed = " ".join(redact_all(text, redacted)[:MAX_SCAN].split())
    scrubbed = _SECRET.sub(REDACTED, collapsed)
    if len(scrubbed) > MAX_MESSAGE:
        scrubbed = scrubbed[: MAX_MESSAGE - 1] + "…"
    return template.format(message=scrubbed)
