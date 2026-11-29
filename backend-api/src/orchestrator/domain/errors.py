"""The error vocabulary use cases raise.

`domain/` imports no web framework (AD-2), so nothing here knows an HTTP status code.
A use case raises one of these; `api/errors.py` is the single place that turns a kind into
a status and a problem document. Adding a kind therefore means adding it to that one
mapping, not scattering `raise HTTPException` through the rules.
"""

from __future__ import annotations


class DomainError(Exception):
    """Base for every error a use case raises deliberately.

    An unexpected exception is a bug and stays a 500; a `DomainError` is a described
    outcome the API is expected to report.
    """


class NotFound(DomainError):
    """The entity named by the request does not exist."""


class Conflict(DomainError):
    """The request is well formed but not valid for the entity's current state."""


class Forbidden(DomainError):
    """The request names a path or entity that exists but is outside the caller's reach —
    story 6-2's `GET /runs/{id}/files`, a path outside the Run's own spec folder."""


class Invalid(DomainError):
    """The request's content breaks a rule the schema alone cannot express."""


class RemoteFailure(DomainError):
    """A git remote refused or could not be reached while a use case served a request.

    `output` is git's own sentence, already redacted by the adapter (AD-5); `hint` is what the
    operator can do about it.
    """

    def __init__(self, *, url: str, output: str, hint: str) -> None:
        super().__init__(f"git failed against {url}: {output}. {hint}")
        self.url = url
        self.output = output
        self.hint = hint
