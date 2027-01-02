"""`RealLogReader`: the last lines of an attempt's log file, read straight off disk.

Plain file I/O, deliberately outside `Workspace` (see `domain/ports/logs.py`'s own
docstring for why). Reading the whole file and slicing its last `n` lines is the simplest
correct implementation for the sizes these logs reach in this release (a single Run's
attempt, not a multi-gigabyte stream); nothing here claims to scale past that.

**Every read is redacted** (AD-5, hard rule 5; defect of 2026-09-20). A harness log is the
one text this system stores that it did not write: `infrastructure/process/runner.py` wires
the child's stdout and stderr straight to the log file descriptor, so whatever a CLI decides
to print is on disk before any code can look at it. OpenCode decides, when it cannot parse
its config, to print that config with `{env:LITELLM_API_KEY}` already resolved — which put a
live Gateway key into a log the API serves in three forms (the paged endpoint, `?download`,
and the Run detail's 40-line tail). Redacting inside this class is what covers all three at
once, because every one of them reads through `tail`, `read_from` or `read_raw`.

It is a mitigation and not a guarantee: a CLI that prints a secret *transformed* — split,
re-encoded, hashed — is not matched by a literal search, and the bytes on disk are never
rewritten. The fix for a leak is still to stop the leak and rotate the credential.
"""

from __future__ import annotations

from collections.abc import Callable, Sequence
from pathlib import Path
from uuid import UUID

from pydantic import SecretStr

from orchestrator.domain.redaction import redact_all, redact_all_bytes, redaction_forms
from orchestrator.infrastructure.settings import Settings

_NEWLINE = ord(b"\n")  # 10 — avoids PLR2004 "magic value" in byte comparisons


def log_secrets(settings: Settings) -> tuple[str, ...]:
    """Every credential the instance holds, as the literal strings a log might contain.

    Derived from the `SecretStr` fields themselves rather than from a hand-kept list, so a
    credential added to `Settings` tomorrow is redacted without anyone remembering to come
    back here — the same reason AD-20 makes the settings module the single statement of what
    configuration is. Blank values are dropped: `redact` treats an empty needle as "nothing
    to do", and this keeps that from being load-bearing.

    Deliberately *not* filtered by length. A pathologically short secret would redact
    aggressively and make a log harder to read; failing to redact one would hand it out.
    Those are not equal costs, and this errs at the readable-but-safe end.
    """
    values = []
    for name in type(settings).model_fields:
        value = getattr(settings, name, None)
        if isinstance(value, SecretStr):
            secret = value.get_secret_value()
            if secret:
                values.append(secret)
    return tuple(values)


def stored_secrets(settings: Settings) -> tuple[str, ...]:
    """The instance's secrets removed from agent-written text that is stored, served or sent:
    `log_secrets` and `LANGFUSE_PUBLIC_KEY`, which the settings keep as a plain string but
    the harness process holds like the others (issue #170)."""
    public = settings.langfuse_public_key
    return (*log_secrets(settings), public) if public else log_secrets(settings)


class RealLogReader:
    """Reads `Attempt.log_path` back for the Run detail's `StepRow.latest.log_tail`.

    `secrets` defaults to empty so a test that reads a fixture log needs no instance
    configuration, and every composition root (`api/providers.py`,
    `api/providers_step_drawer.py`, `infrastructure/dbos/startup.py`) builds
    `RealLogReader(log_secrets(settings)).for_runs(…)` with the Run's Project values
    (AD-34: every project variable is treated as secret). `tests/unit/test_log_redaction.py`
    and `test_log_redaction_project_values.py` assert none of them constructs a bare
    reader, because a default that is safe in a test and wrong in production has to be held
    in place by something.
    """

    def __init__(
        self,
        secrets: Sequence[str] = (),
        run_values: Callable[[UUID], Sequence[str]] | None = None,
    ) -> None:
        self._secrets = tuple(s for s in secrets if s)
        self._run_values = run_values

    def for_runs(self, run_values: Callable[[UUID], Sequence[str]]) -> RealLogReader:
        """This reader, also redacting the Project values `run_values` answers for the Run a
        log belongs to."""
        return RealLogReader(self._secrets, run_values=run_values)

    def _values(self, path: str) -> tuple[str, ...]:
        """The instance secrets plus every form of the Project values of the Run whose folder
        holds `path` (`logs/{run_id}/…`, the one layout `application/steps/context.log_path`
        defines; `domain/redaction.redaction_forms`). A path outside that layout is redacted
        with the instance secrets only (issue #157)."""
        if self._run_values is None:
            return self._secrets
        file = Path(path)
        if file.parent.parent.name != "logs":
            return self._secrets
        try:
            run_id = UUID(file.parent.name)
        except ValueError:
            return self._secrets
        return self._run_secrets(run_id)

    def _run_secrets(self, run_id: UUID) -> tuple[str, ...]:
        if self._run_values is None:
            return self._secrets
        return (*self._secrets, *redaction_forms(self._run_values(run_id)))

    def redact(self, run_id: UUID, text: str) -> str:
        """`text`, an agent-written file read for the Run `run_id`, redacted as its logs are
        (a `domain/redaction.TextRedactor`; issue #170)."""
        return redact_all(text, self._run_secrets(run_id))

    def tail(self, path: str | None, n: int) -> list[str]:
        """The last `n` lines of the file at `path`; `[]` when there is nothing to read.

        `is_file()` and the read are two calls, not one: a log `worktree_gc` (SPEC CAP-11)
        sweeps between them would otherwise turn a routine detail read into a 500 rather
        than the same `[]` a request that arrived a moment later would get.
        """
        if path is None:
            return []
        file = Path(path)
        try:
            if not file.is_file():
                return []
            lines = file.read_text(encoding="utf-8", errors="replace").splitlines()
        except OSError:
            return []
        if n <= 0:
            return []
        values = self._values(path)
        return [redact_all(line, values) for line in lines[-n:]]

    def read_from(self, path: str, cursor: int, limit: int) -> tuple[list[str], int, bool] | None:
        """Up to `limit` complete lines from byte `cursor`; `None` on `OSError` (GC'd).

        Opens in binary mode and seeks to `cursor`, so an O(1) seek serves each
        poll regardless of how large the file has grown. Incomplete trailing lines
        (no `\\n` yet) are withheld, keeping the byte cursor deterministic.

        **The cursor counts bytes on disk, and redaction happens after it is computed.**
        `***` is shorter than the credential it replaces, so a cursor derived from the
        redacted text would drift a little further from the file on every page until the
        poll was reading the wrong offsets entirely.
        """
        try:
            with Path(path).open("rb") as f:
                f.seek(cursor)
                chunk = f.read()
        except OSError:
            return None
        total_size = cursor + len(chunk)
        if not chunk:
            return ([], cursor, True)
        last_nl = chunk.rfind(b"\n")
        if last_nl == -1:
            return ([], cursor, False)
        complete = chunk[: last_nl + 1]
        values = self._values(path)
        all_lines = complete.decode("utf-8", errors="replace").splitlines()
        if len(all_lines) > limit:
            count = 0
            for i, byte_val in enumerate(complete):
                if byte_val == _NEWLINE:
                    count += 1
                    if count == limit:
                        next_cursor = cursor + i + 1
                        page = [redact_all(line, values) for line in all_lines[:limit]]
                        return (page, next_cursor, next_cursor >= total_size)
        next_cursor = cursor + last_nl + 1
        return (
            [redact_all(line, values) for line in all_lines],
            next_cursor,
            next_cursor >= total_size,
        )

    def read_raw(self, path: str) -> bytes | None:
        """The full raw content of the file, redacted, or `None` on `OSError` (GC'd).

        Redacted on the bytes, never decoded: decoding to redact and re-encoding would
        rewrite every byte sequence that is not valid UTF-8 — a download is meant to be the
        file, and only the secrets in it should differ.
        """
        try:
            data = Path(path).read_bytes()
        except OSError:
            return None
        return redact_all_bytes(data, self._values(path))
