"""AD-17's frozen anchors, as a rule: what is protected, what changed, and which is a hit.

`domain/ports/protected_paths.py` declared the *seam* in Epic 4 — `git.commit` already
routes a hit to `status: error, park: protected_path` — and said the rule itself belongs
here, because it needs the anchor set and the agent ranges of the row's frame (or of the Run,
outside any frame) to say anything at all. This is that rule, and it is pure: `build`
composes the anchor set out of the folders a Run names, `uncommitted` reads
`git status --porcelain`, and `check` subtracts the Operator's accepted files and reports
what is left.

**Why `AGENTS.md` is not in the set.** AD-17 protects *every* `AGENTS.md`, and "creating one
is a hit" — a path that does not exist yet cannot be enumerated, so the rule asks about the
file's name rather than looking it up. Everything else is a literal path: a Run's spec
folders, its initiative folder's epic list, and the test files the frame froze.

**Why `FrameAnchors` exists.** The two call sites AD-17 names check different ranges on
purpose: the agent tail checks "what this attempt just did", the commit-guard checks
"everything the agent did in this frame, plus whatever is still uncommitted". The tail
computes its own range and calls `check` directly, because it needs each hit's *kind* for
the record. The commit-guard cannot: `git_commit.py` knows only what it staged, and the
`ProtectedPaths` protocol is frozen by an existing test at one path-only method. So the
walker binds the frame's facts — its anchors, its worktree and the ranges its attempts
recorded — into this object, and `git.commit` reaches AD-17's full scope through the call it
already makes, unchanged.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from fnmatch import fnmatchcase
from pathlib import Path, PurePosixPath
from typing import Any

from orchestrator.application.rules.frames import in_frame
from orchestrator.domain.entities.gate_record import GateRecord
from orchestrator.domain.entities.run import Run
from orchestrator.domain.ports.git import Change, ChangeKind, Git

#: Where a hit list travels once the rule has run: `StepResult.payload`, carried onto the
#: park's own gate record by `use_cases/writers.py::park_run`, one entry per file. Written
#: by both call sites AD-17 names (`steps/agent_tail.py::protected`, with a `kind`;
#: `steps/git_commit.py`, paths only — `ProtectedPaths.check` answers no kinds and its
#: member set is frozen), and read back by the Accept (6.6): the files an Operator accepts
#: have to be exactly the files the Run reported.
HITS_KEY = "hits"
HIT_PATH_KEY = "path"
HIT_KIND_KEY = "kind"

#: The three documents a folder contributes, as AD-17 names them.
SPEC_FILENAME = "SPEC.md"
STORIES_FILENAME = "stories.yaml"
EPICS_FILENAME = "epics.yaml"

#: The constitution, protected wherever it is and whether or not it exists yet.
AGENTS_FILENAME = "AGENTS.md"

WRITES_KEY = "writes"

#: What `git status --porcelain` separates its status letters from the path with: `XY path`.
STATUS_PREFIX = 3

#: How porcelain writes a rename or a copy — the only two lines that carry *two* paths. The
#: arrow alone is not the discriminator: an ordinary tracked file may hold those four bytes
#: in its name, and splitting on it would invent two paths and drop the real one.
RENAME_ARROW = " -> "
RENAMED = "R"
COPIED = "C"

#: The status letters a code can carry, for the kind each line reports.
UNTRACKED = "??"
ADDED = "A"
DELETED = "D"


def build(
    *,
    spec_folders: Sequence[str],
    initiative_folder: str,
    frozen_test_files: Sequence[str],
) -> frozenset[str]:
    """The literal paths this Run's agents may not touch (AD-17).

    `spec_folders` is plural because a Template with an epic loop binds one per epic; an
    empty string is a Run that declares none rather than a folder named `""`. The frozen
    test files arrive already resolved — they are the tree at the frame's first attempt, as
    `Git.list_files` answered it, so nothing here globs a filesystem.
    """
    anchors = {path for path in frozen_test_files if path}
    for folder in spec_folders:
        if folder:
            anchors.add(f"{folder}/{SPEC_FILENAME}")
            anchors.add(f"{folder}/{STORIES_FILENAME}")
    if initiative_folder:
        anchors.add(f"{initiative_folder}/{EPICS_FILENAME}")
    return frozenset(anchors)


#: The anchors only the Operator changes, wherever they sit: a senior never approves one.
DOCUMENTS = frozenset({SPEC_FILENAME, STORIES_FILENAME, EPICS_FILENAME, AGENTS_FILENAME})


def is_document(path: str) -> bool:
    """Whether `path` is one of the four documents, by basename."""
    return PurePosixPath(path).name in DOCUMENTS


def declared(with_resolved: Mapping[str, Any]) -> tuple[str, ...]:
    paths = with_resolved.get(WRITES_KEY)
    if not isinstance(paths, Sequence) or isinstance(paths, str):
        return ()
    return tuple(path for path in paths if isinstance(path, str))


def uncommitted(status: str) -> tuple[Change, ...]:
    """What the worktree holds that no commit does, as `git status --porcelain` says it.

    Untracked files included — an anchor an agent wrote and never committed is the same hit
    as one it committed — and a rename split into the two ends AD-17 reads it as.
    """
    changes: list[Change] = []
    for line in status.splitlines():
        if not line.strip():
            continue
        code, path = line[:STATUS_PREFIX].strip(), line[STATUS_PREFIX:].strip()
        if (RENAMED in code or COPIED in code) and RENAME_ARROW in path:
            changes.extend(_two_ends(path))
            continue
        changes.append(Change(path=path, kind=_kind(code)))
    return tuple(changes)


def untracked(status: str) -> frozenset[str]:
    """The paths `git status --porcelain` reported as untracked — the `??` lines, by name.

    Separate from `uncommitted` on purpose, and not derivable from it: there, an untracked
    file is an `added` change like any other, which is the right answer for AD-17 and the
    wrong one here. What this answers is *what git has never heard of*, and it exists for
    the one question only the index can settle — whether `git add -A -- {path}` is a command
    at all. For a tracked path that has just been moved away it is (the deletion reaches the
    index); for an untracked one it is `fatal: pathspec '{path}' did not match any files`,
    exit 128, which the archive rename hit in production on 2026-09-25 and reported to the
    Operator as a bare `internal: GitError`.
    """
    names: set[str] = set()
    for line in status.splitlines():
        if line[:STATUS_PREFIX].strip() == UNTRACKED:
            names.add(line[STATUS_PREFIX:].strip())
    return frozenset(names)


def check(
    changed: Sequence[Change], protected: frozenset[str], accepted: Sequence[str]
) -> tuple[Change, ...]:
    """The protected paths among `changed`, minus the ones the Operator accepted (AD-9).

    One entry per path: the callers union a commit range with the uncommitted tree, so the
    same file can arrive twice, and what the Operator reads is a list of files rather than a
    list of observations. The first mention wins, which is the range's own order.
    """
    excluded = frozenset(accepted)
    hits: dict[str, Change] = {}
    for change in changed:
        if change.path in excluded or change.path in hits:
            continue
        if change.path in protected or PurePosixPath(change.path).name == AGENTS_FILENAME:
            hits[change.path] = change
    return tuple(hits.values())


def scope_of(frame: str | None) -> str:
    """The key an accept is stored under: the row's frame, or `""` outside any loop."""
    return frame or ""


def accepted_for(
    run_wide: Sequence[str], frame_accepts: Mapping[str, Sequence[str]], frame: str | None
) -> tuple[str, ...]:
    """What a check of a row in `frame` excludes: the pre-issue-#2 list, which is Run-wide,
    plus the accepts of exactly that scope (AD-17). An `epics[i]` row is its own scope."""
    return tuple(dict.fromkeys((*run_wide, *frame_accepts.get(scope_of(frame), ()))))


def accepted_under(
    run_wide: Sequence[str], frame_accepts: Mapping[str, Sequence[str]], frame: str | None
) -> tuple[str, ...]:
    """`accepted_for`, plus the accepts of every scope nested under `frame`: what a check that
    re-reads the diffs of those frames excludes, since an accept covers the diff it was given
    for. Outside any loop it is `accepted_for`: `""` is the scope of the rows outside every
    loop, not the parent of the loops, and `walk_frame.read_frame` reads no loop's ranges there.
    """
    scope = scope_of(frame)
    if not scope:
        return accepted_for(run_wide, frame_accepts, frame)
    nested = (
        path
        for key, paths in frame_accepts.items()
        if key != scope and in_frame(key, scope)
        for path in paths
    )
    return tuple(dict.fromkeys((*accepted_for(run_wide, frame_accepts, frame), *nested)))


def with_accepts(
    frame_accepts: Mapping[str, Sequence[str]], frame: str | None, files: Sequence[str]
) -> dict[str, tuple[str, ...]]:
    """`frame_accepts` with `files` added under the scope of `frame`, without duplicates."""
    scope = scope_of(frame)
    merged = tuple(dict.fromkeys((*frame_accepts.get(scope, ()), *files)))
    return {**{key: tuple(paths) for key, paths in frame_accepts.items()}, scope: merged}


def all_accepted(run: Run) -> tuple[str, ...]:
    """Every file the Run has accepted in any scope, the legacy list first, once each."""
    scoped = (path for paths in run.frame_accepts.values() for path in paths)
    return tuple(dict.fromkeys((*run.accepted_paths, *scoped)))


def folder_patterns(writes: Sequence[str], initiative_folder: str, slug: str) -> tuple[str, ...]:
    """A conversation row's `writes` as patterns under `{initiative_folder}/{slug}/`.

    Blank folder or slug is a Run that cannot say where its product is: it exempts nothing.
    """
    if not initiative_folder.strip() or not slug.strip():
        return ()
    return tuple(f"{initiative_folder}/{slug}/{entry}" for entry in writes)


def matches(path: str, pattern: str) -> bool:
    """Segment by segment: equal `/` counts, each segment `fnmatchcase`.

    A path with a `.` or `..` segment, or an absolute one, never matches: it could name a
    place outside the folder the pattern spells.
    """
    segments = path.split("/")
    if path.startswith("/") or "." in segments or ".." in segments:
        return False
    parts = pattern.split("/")
    return len(segments) == len(parts) and all(map(fnmatchcase, segments, parts, strict=True))


def check_interactive(
    changed: Sequence[Change],
    protected: frozenset[str],
    accepted: Sequence[str],
    allowed: Sequence[str],
) -> tuple[Change, ...]:
    """`check` for an interactive Run (AD-17 amended, R1): every document is an anchor wherever
    it sits, minus what the Operator accepted and the paths `allowed` lets through.

    An `AGENTS.md` is never let through by a pattern.
    """
    excluded = frozenset(accepted)
    hits: dict[str, Change] = {}
    for change in changed:
        path = change.path
        if path in excluded or path in hits:
            continue
        name = PurePosixPath(path).name
        if path not in protected and name not in DOCUMENTS:
            continue
        if name != AGENTS_FILENAME and any(matches(path, pattern) for pattern in allowed):
            continue
        hits[path] = change
    return tuple(hits.values())


@dataclass(frozen=True)
class FrameAnchors:
    """The anchors and agent ranges of one row's frame, or of the Run for a row outside any
    frame, as `StepPorts.protected_paths` (AD-17).

    The `ProtectedPaths` the walker binds per row. `check` keeps the protocol's path-only
    signature — `tests/unit/test_run_environment.py` fixes the member set — and supplies
    what `git_commit.py` cannot know: every `start_sha .. end_sha` an attempt of this frame
    recorded, resolved through the same `Git` port everything else uses.
    """

    git: Git
    #: The worktree the frame's rows run in; the ranges are diffed inside it.
    worktree: Path
    anchors: frozenset[str] = field(default_factory=frozenset)
    #: `(start_sha, end_sha)` per attempt of the frame that recorded both (AD-8's two halves).
    ranges: tuple[tuple[str, str], ...] = ()
    #: The submodule the *row being checked* declares, normalised, or `""` (AD-9, AD-17 — H4,
    #: 2026-09-23). A `workdir` row's attempts recorded their `start_sha`/`end_sha` inside
    #: that submodule's repository, so the ranges are diffed there and every path they answer
    #: is re-spelled `{workdir}/…` — the one spelling every hit of a hub Run is reported in,
    #: the one `run.accepted_paths` excludes by, and the one the frame's anchor set already
    #: holds a workdir frame's frozen tests under (`steps/agent_workdir.py`).
    workdir: str = ""
    #: An `interactive`-lane Run: every document is an anchor, minus `allowed` (R1).
    interactive: bool = False
    #: The patterns the nearest `conversation` row's `writes` let through, in the folder.
    allowed: tuple[str, ...] = ()
    #: Auto lane only: the exact paths the `agent` rows that ran since the previous
    #: `git.commit` declared in `writes` (issue #120, owner decision 2026-12-31, option b).
    declared: tuple[str, ...] = ()

    def check(self, *, changed: Sequence[str], accepted: Sequence[str]) -> tuple[str, ...]:
        """AD-17's second call site: the frame's agent ranges, plus what the row staged."""
        tree = self.worktree / self.workdir if self.workdir else self.worktree
        agent: list[Change] = []
        for start, end in self.ranges:
            agent.extend(self.git.diff_changes(tree, start, end))
        if self.workdir:
            agent = [replace(hit, path=f"{self.workdir}/{hit.path}") for hit in agent]
        seen = [*agent, *_staged(changed)]
        if self.interactive:
            return tuple(
                h.path for h in check_interactive(seen, self.anchors, accepted, self.allowed)
            )
        excluded = (*accepted, *self.declared)
        return tuple(hit.path for hit in check(seen, self.anchors, excluded))


def _staged(changed: Sequence[str]) -> list[Change]:
    """What the commit-guard staged, as changes. `git_commit.py` strips porcelain's status
    letters and keeps the remainder, so a *rename* of an anchor arrives as the single string
    `old -> new`, which matches no anchor and no basename — and the code that would say
    whether it is one is the part that was stripped. Both readings are therefore offered:
    the string as it came, and the two ends AD-17 reads a rename as. Only a real anchor is a
    hit, so the reading that was wrong costs nothing.

    The kind is `modified` for the string itself: the commit-guard reports paths and not
    kinds, and nothing downstream of it reads one.
    """
    changes: list[Change] = []
    for entry in changed:
        changes.append(Change(path=entry, kind="modified"))
        if RENAME_ARROW in entry:
            changes.extend(_two_ends(entry))
    return changes


def _two_ends(path: str) -> tuple[Change, ...]:
    """One `old -> new` line as the two changes AD-17 reads it as: moving a protected file
    away is losing it, and what arrived under the new name is a new file."""
    old, new = path.split(RENAME_ARROW, 1)
    return (Change(path=old.strip(), kind="deleted"), Change(path=new.strip(), kind="added"))


def _kind(code: str) -> ChangeKind:
    """One porcelain status code as a change kind; anything unlisted is a modification."""
    if code == UNTRACKED or ADDED in code:
        return "added"
    if DELETED in code:
        return "deleted"
    return "modified"


def hits_payload(hits: Sequence[Change] | Sequence[str]) -> dict[str, Any]:
    """One hit list as a `StepResult.payload` — the shape both call sites write (6.6).

    `Change` entries keep their kind, which is what the protected-path body renders each
    file's added/deleted/modified mark from; plain strings are the commit-guard's own,
    whose rule answers paths only, and they carry no kind rather than an invented one.
    """
    entries: list[dict[str, str]] = []
    for hit in hits:
        if isinstance(hit, Change):
            entries.append({HIT_PATH_KEY: hit.path, HIT_KIND_KEY: hit.kind})
            continue
        entries.append({HIT_PATH_KEY: hit})
    return {HITS_KEY: entries}


def park_record_payload(records: Sequence[GateRecord], run: Run) -> dict[str, Any]:
    """The payload of the record that parked this Run, or `{}` for a Run that is not parked.

    The last record whose `event` is the Run's own `park_kind` — `run_views.py::
    _needs_you_since` already reads the gate record this same way, and for the same reason:
    the three park fields are overwritten by the next park, while the records are
    append-only, so the record is where a stop's own details survive.

    Generic in shape, but AD-17's hit list is the only thing that has ever travelled on one,
    which is why the reader lives beside the rule that writes it.
    """
    if run.park_kind is None:
        return {}
    matching = [record for record in records if record.event == run.park_kind]
    return dict(matching[-1].payload) if matching else {}


def hit_paths(payload: dict[str, Any]) -> tuple[str, ...]:
    """The paths a park's payload named, in the order the rule reported them.

    Defensive about its own stored shape for the reason `rules/signals.py::accepted_files`
    is about the operator's: this is JSONB read back out of a column, so an entry that is
    not a mapping with a string path is not a path at all rather than a crash on a read.
    """
    entries = payload.get(HITS_KEY)
    if not isinstance(entries, list | tuple):
        return ()
    found: list[str] = []
    for entry in entries:
        if isinstance(entry, dict) and isinstance(entry.get(HIT_PATH_KEY), str):
            found.append(entry[HIT_PATH_KEY])
    return tuple(found)
