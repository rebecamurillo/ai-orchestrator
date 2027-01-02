"""`RealLogReader`'s `run_values` edges: which paths get a Run's values, and how (#157)."""

from __future__ import annotations

from pathlib import Path
from uuid import UUID

from orchestrator.domain.redaction import REDACTION
from orchestrator.infrastructure.process.logs import RealLogReader

RUN_ID = UUID("01940000-0000-7000-8000-000000000157")


def resolver(asked: list[UUID], *values: str):  # type: ignore[no-untyped-def]
    def resolve(run_id: UUID) -> tuple[str, ...]:
        asked.append(run_id)
        return values

    return resolve


def write(path: Path, text: str) -> str:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(text, encoding="utf-8")
    return str(path)


def test_a_path_outside_the_logs_layout_is_not_resolved(tmp_path: Path) -> None:
    asked: list[UUID] = []
    path = write(tmp_path / "elsewhere" / str(RUN_ID) / "1.log", "v\n")

    assert RealLogReader((), run_values=resolver(asked, "v")).tail(path, 5) == ["v"]
    assert asked == []


def test_a_folder_that_is_not_a_run_id_is_not_resolved(tmp_path: Path) -> None:
    asked: list[UUID] = []
    path = write(tmp_path / "logs" / "analysis" / "1.log", "v\n")

    assert RealLogReader((), run_values=resolver(asked, "v")).tail(path, 5) == ["v"]
    assert asked == []


def test_blank_values_from_the_resolver_are_ignored(tmp_path: Path) -> None:
    path = write(tmp_path / "logs" / str(RUN_ID) / "1.log", "ab\n")

    assert RealLogReader((), run_values=resolver([], "", "b")).tail(path, 5) == [f"a{REDACTION}"]


def test_a_zero_line_tail_reads_nothing_and_resolves_nothing(tmp_path: Path) -> None:
    asked: list[UUID] = []
    path = write(tmp_path / "logs" / str(RUN_ID) / "1.log", "v\n")

    assert RealLogReader((), run_values=resolver(asked, "v")).tail(path, 0) == []
    assert asked == []


def test_a_limited_page_is_redacted_and_its_cursor_counts_bytes_on_disk(tmp_path: Path) -> None:
    path = write(tmp_path / "logs" / str(RUN_ID) / "1.log", "a=value\nb=value\n")
    result = RealLogReader((), run_values=resolver([], "value")).read_from(path, 0, 1)

    assert result == ([f"a={REDACTION}"], len(b"a=value\n"), False)


def test_the_download_replaces_the_longer_value_before_its_prefix(tmp_path: Path) -> None:
    path = write(tmp_path / "logs" / str(RUN_ID) / "1.log", "k=secret-long\n")
    raw = RealLogReader(("secret",), run_values=resolver([], "secret-long")).read_raw(path)

    assert raw == f"k={REDACTION}\n".encode()


def test_a_missing_download_is_none_and_resolves_nothing(tmp_path: Path) -> None:
    asked: list[UUID] = []
    path = str(tmp_path / "logs" / str(RUN_ID) / "gone.log")

    assert RealLogReader((), run_values=resolver(asked, "v")).read_raw(path) is None
    assert asked == []
