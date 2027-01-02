"""In-memory `Git` — the one fake for that port (AD-18). Reuse it; do not write another.

It scripts answers rather than simulating git: each method takes a list of what to answer,
in order, and an entry that is an exception is raised instead of returned. Running past the
end of a list repeats the last entry, so a test that scripted one answer is asserting that
answer and not the length of a list.

Any exception, not only a `GitError`: the adapter also raises `OSError` on ordinary paths —
an unwritable `WORK_DIR`, a `git` that is not on `PATH` — and a fake that could only express
git's own refusals would leave the rule that turns those into a failed line untested.

Two properties are copied from the adapter, because a use case tested against a weaker
double would pass here and fail against a real process:

- **Every call is recorded, with its arguments.** "`fetch_base` was called and `clone_base`
  was not" is a rule of the clone check, and only a call log can settle it.
- **A command takes time.** The adapter's line durations come from the `Clock`, so this fake
  advances the `FakeClock` it is given by `seconds` on every call. Without that a line's
  `seconds` would be zero for every scenario and nothing would be asserting them.

4.8 completed the port, so the worktree half is scripted the same way: `worktree_add`,
`sync`, `merge` (S4), `status`, `stage`, `commit`, `diff_names`, `diff_changes`, `diff` (6.6),
`push`, `head_sha`, `remove_worktree` and `delete_branch` each take a list, an entry that is
an exception is raised, and every call is logged with its arguments — which is what lets "the
spec folder was staged before everything else" and "no push command ran" be assertions rather
than hopes. H1's `submodule_update` and `submodule_checkout` are scripted the same way; the
second one's `None` is the port's "not an initialized submodule", which is the one answer a
test has to ask for on purpose because it is the one that parks the Run.

H2's `commit` and `push` gained an optional `workdir` keyword. It joins the recorded call only
when the caller passed one, so every pre-H2 `.called("commit")`/`.called("push")` unpacking —
`agent.py`'s WIP/prepare commits, `run_files.py`'s spec edit, this kind's own earlier tests —
keeps the exact tuple shape it always had; only a test that scripts a `workdir` sees the extra
element. Their scripted answers are unchanged (`DEFAULT_SHA` and `""`), because a test that
wants "not an initialized submodule" scripts `None` on purpose, the same rule H1's
`submodule_checkout` already reads by. `submodule_default_branch` is scripted like every other
method with no worktree-half precedent.

H6's `submodule_path` — the read-only probe a `workdir` dispatch verifies itself with — is
scripted the same way, with one twist the others do not need: its unscripted answer is the
workdir it was asked about (`RESOLVES` below), because "yes, that is an initialized
submodule" is a fact about the argument rather than a fixed value. `None` is scripted on
purpose, and it is the park. That the probe and `submodule_update` are different methods is
what lets a test assert "this dispatch mutated no checkout" as a call-log fact.

H7's `status` gained a keyword-only `ignore_submodules`, and follows H2's rule twice over: it
joins the recorded call only when it is asked for, so every existing `.called("status")`
unpacking keeps its one-element shape, and its *answer* comes from a second script,
`status_ignoring_submodules`, only when a test wrote one — a test that scripted `status` alone
gets that answer for both forms, which is every test written before the flag existed.

The planner asks the same three questions of many refs and paths, and "which answer came
back" matters more to it than "how many answers were scripted", so three of the methods
also take a **mapping**: `refs` (branch -> sha), `files` (`(ref, path)` -> text) and
`listings` (`(ref, prefix)` -> paths). A mapping that is not given is not used, so every
caller written against the sequential script keeps exactly the behaviour it had; a key a
mapping does not hold is the port's own "not there" — `None`, `None` and `()`.

H4 adds three more of the same shape, keyed by the **tree** a call was made in: `heads`
(path -> the `head_sha` script for that tree), `statuses` (path -> porcelain) and `changes`
(path -> the `diff_changes` answer). A `workdir` `agent` row asks `head_sha`, `status` and
`diff_changes` of two trees inside one attempt, and a positional script could only say "the
second call" where the test means "the hub". Same rule as the three above: a mapping that is
not given is not used, and a tree it does not hold falls through to the sequential script, so
every single-tree test keeps the behaviour it had.
"""

from __future__ import annotations

from collections.abc import Sequence
from pathlib import Path, PurePosixPath
from typing import Any

from orchestrator.domain.ports.git import Change, CloneResult, NoUpstream, RemoteRef
from orchestrator.domain.ports.git_commit_blocker import CommitBlocker
from tests.unit.fakes.clock import FakeClock
from tests.unit.fakes.git_analysis import AnalysisScript, FakeAnalysisGit

#: The answers a reachable repository with no BMAD manifest gives.
DEFAULT_SHA = "0f1e2d3c4b5a69788796a5b4c3d2e1f00f1e2d3c"
DEFAULT_REF = RemoteRef(ref="HEAD", sha=DEFAULT_SHA)
DEFAULT_CLONE = CloneResult(seconds=1.0, bytes=4096)

#: What `submodule_update` answers for a worktree holding none — the ordinary case for
#: every Run that is not a hub Run (AD-14, story H1).
DEFAULT_SUBMODULES: tuple[str, ...] = ()

#: What `submodule_path` answers when nobody scripted it: the workdir it was asked about,
#: normalised — "yes, that folder is an initialized submodule". `None` is the one answer that
#: carries a park (AD-9's `not an initialized submodule`), so it is never the unscripted
#: default, the same rule `submodule_checkout`'s `DEFAULT_SHA` reads by (H6, 2026-09-23).
#: A sentinel rather than a constant path, because the honest answer depends on the argument.
RESOLVES = "<the workdir this call asked about>"

#: What `submodule_default_branch` answers when nobody scripted it — a name distinct from
#: `DEFAULT_BRANCH` (`step_fixtures.py`'s hub/Run Repository default) so a test that forgets
#: to script the comparison branch fails loudly rather than passing by coincidence (H2).
DEFAULT_MEMBER_BRANCH = "member-main"


class FakeGit(FakeAnalysisGit):
    """Scripted answers, a call log, and a clock that moves once per command."""

    def __init__(  # noqa: PLR0913 — one keyword per port method, each optional
        self,
        *,
        clock: FakeClock | None = None,
        seconds: float = 0.0,
        ls_remote: list[Any] | None = None,
        base_exists: list[Any] | None = None,
        clone_base: list[Any] | None = None,
        fetch_base: list[Any] | None = None,
        branch_exists: list[Any] | None = None,
        read_file: list[Any] | None = None,
        list_files: list[Any] | None = None,
        worktree_add: list[Any] | None = None,
        sync: list[Any] | None = None,
        merge: list[Any] | None = None,
        merge_in_progress: list[Any] | None = None,
        divergent_branch: list[Any] | None = None,
        commit_blocker: list[Any] | None = None,
        status: list[Any] | None = None,
        status_ignoring_submodules: list[Any] | None = None,
        stage: list[Any] | None = None,
        ignored: list[Any] | None = None,
        commit: list[Any] | None = None,
        diff_names: list[Any] | None = None,
        diff_changes: list[Any] | None = None,
        diff: list[Any] | None = None,
        push: list[Any] | None = None,
        submodule_update: list[Any] | None = None,
        submodule_path: list[Any] | None = None,
        submodule_checkout: list[Any] | None = None,
        submodule_default_branch: list[Any] | None = None,
        head_sha: list[Any] | None = None,
        remove_worktree: list[Any] | None = None,
        delete_branch: list[Any] | None = None,
        refs: dict[str, str] | None = None,
        files: dict[tuple[str, str], str] | None = None,
        listings: dict[tuple[str, str], list[str]] | None = None,
        heads: dict[str, list[Any]] | None = None,
        statuses: dict[str, str] | None = None,
        changes: dict[str, tuple[Change, ...]] | None = None,
        analysis: AnalysisScript | None = None,
    ) -> None:
        self.clock = clock
        self.seconds = seconds
        self.calls: list[tuple[str, tuple[Any, ...]]] = []
        self.refs = refs
        self.files = files
        self.listings = listings
        self.heads = heads
        self.statuses = statuses
        self.changes = changes
        self.analysis = analysis or AnalysisScript()
        #: How far each per-tree `heads` script has been read — one cursor per tree, so the
        #: hub's start/end pair is not consumed by the submodule's own two calls (H4).
        self._head_used: dict[str, int] = {}
        self._concluded = False
        self._scripts: dict[str, list[Any]] = {
            "ls_remote": ls_remote or [DEFAULT_REF],
            "base_exists": base_exists or [False],
            "clone_base": clone_base or [DEFAULT_CLONE],
            "fetch_base": fetch_base or [None],
            "branch_exists": branch_exists or [True],
            "read_file": read_file or [None],
            "list_files": list_files or [()],
            "worktree_add": worktree_add or [""],
            "sync": sync or [""],
            # `None` rather than a sha: a fake nobody scripted has nothing to merge, which
            # is the answer that changes no branch (`already merged`, S4).
            "merge": merge if merge is not None else [None],
            "merge_in_progress": merge_in_progress or [False],
            # `None`: a branch ahead of, level with or behind its origin head (#126)
            "divergent_branch": divergent_branch or [None],
            # `None`: a worktree on its branch with no rebase stopped, where a commit moves the
            # branch — the state a test that never mentions it stands in (#142).
            "commit_blocker": commit_blocker or [None],
            "status": status or [""],
            # Not a port method of its own: the answer `status(ignore_submodules=True)` gives
            # when a test scripted one. Unscripted, the flag changes nothing the fake says,
            # so every test written before H7 keeps the answer it scripted (H7, 2026-09-24).
            "status_ignoring_submodules": status_ignoring_submodules or [],
            "stage": stage or [None],
            # nothing ignored: a fake nobody scripted stages every path it is handed (#53)
            "ignored": ignored or [frozenset()],
            "commit": commit or [DEFAULT_SHA],
            "diff_names": diff_names or [()],
            "diff_changes": diff_changes or [()],
            "diff": diff or [""],
            "push": push or [""],
            # `()` rather than a path: a fake nobody scripted stands in a worktree with no
            # submodules, which is every Run that is not a hub Run (H1).
            "submodule_update": (
                submodule_update if submodule_update is not None else [DEFAULT_SUBMODULES]
            ),
            # the workdir it was asked about rather than `None`, for the same reason
            # `submodule_checkout` answers a sha: `None` is the park (H6).
            "submodule_path": submodule_path or [RESOLVES],
            # a sha rather than `None`: `None` is the one answer that carries a park —
            # "not an initialized submodule" — so it is never the unscripted default (H1).
            "submodule_checkout": submodule_checkout or [DEFAULT_SHA],
            # a branch name rather than `None`: `None` is what a `git.push` row's default-
            # branch comparison reads as "cannot tell yet", and a test asking for it scripts
            # it on purpose (H2).
            "submodule_default_branch": submodule_default_branch or [DEFAULT_MEMBER_BRANCH],
            "head_sha": head_sha or [DEFAULT_SHA],
            "remove_worktree": remove_worktree or [None],
            "delete_branch": delete_branch or [None],
        }
        self._used: dict[str, int] = dict.fromkeys(self._scripts, 0)

    # ── the port ─────────────────────────────────────────────────────────────

    def ls_remote(self, url: str, ref: str | None = None) -> RemoteRef | None:
        if self.refs is not None and ref is not None:
            self._record("ls_remote", (url, ref))
            return _remote_ref(ref, self.refs.get(ref))
        answer: RemoteRef | None = self._answer("ls_remote", (url, ref))
        return answer

    def base_exists(self, dest: Path) -> bool:
        answer: bool = self._answer("base_exists", (dest,))
        return answer

    def clone_base(self, url: str, dest: Path) -> CloneResult:
        answer: CloneResult = self._answer("clone_base", (url, dest))
        return answer

    def fetch_base(self, dest: Path, branch: str) -> None:
        self._answer("fetch_base", (dest, branch))

    def branch_exists(self, dest: Path, branch: str) -> bool:
        answer: bool = self._answer("branch_exists", (dest, branch))
        return answer

    def read_file(self, dest: Path, ref: str, path: str) -> str | None:
        if self.files is not None:
            self._record("read_file", (dest, ref, path))
            return self.files.get((ref, path))
        answer: str | None = self._answer("read_file", (dest, ref, path))
        return answer

    def list_files(self, dest: Path, ref: str, prefix: str) -> tuple[str, ...]:
        if self.listings is not None:
            self._record("list_files", (dest, ref, prefix))
            return tuple(self.listings.get((ref, prefix), ()))
        answer: tuple[str, ...] = self._answer("list_files", (dest, ref, prefix))
        return answer

    # ── the worktree half (4.8) ──────────────────────────────────────────────

    def worktree_add(self, base: Path, path: Path, branch: str, start_point: str | None) -> str:
        answer: str = self._answer("worktree_add", (base, path, branch, start_point))
        return answer

    def sync(self, worktree: Path, branch: str) -> str | None:
        answer: str | None = self._answer("sync", (worktree, branch))
        return answer

    def merge(self, worktree: Path, branch: str) -> str | NoUpstream | None:
        answer: str | NoUpstream | None = self._answer("merge", (worktree, branch))
        return answer

    def divergent_branch(self, worktree: Path) -> str | None:
        answer: str | None = self._answer("divergent_branch", (worktree,))
        return answer

    def merge_in_progress(self, worktree: Path) -> bool:
        answer: bool = self._answer("merge_in_progress", (worktree,))
        return answer and not self._concluded

    def commit_blocker(self, worktree: Path) -> CommitBlocker | None:
        answer: CommitBlocker | None = self._answer("commit_blocker", (worktree,))
        return answer

    def status(self, worktree: Path, *, ignore_submodules: bool = False) -> str:
        """Porcelain, optionally with submodule state left out of it (H7, 2026-09-24).

        Same rule H2 gave `commit`'s `workdir`: the flag joins the recorded call only when it
        is asked for, so every pre-H7 `.called("status")` unpacking — `git_commit.py`'s two,
        `agent_workdir.py`'s pair — keeps its one-element `(worktree,)` shape, and only a
        test that asks for the exclusion sees the second element.

        The *answer* it gives comes from the `status_ignoring_submodules` script when a test
        wrote one, and from the ordinary `status` path when none did: a fake scripts answers
        rather than simulating git, and only a test knows which of its porcelain lines is a
        gitlink. So a test asserting the exclusion scripts both forms, and every other test
        keeps the answer it already scripted.
        """
        arguments: tuple[Any, ...] = (worktree, True) if ignore_submodules else (worktree,)
        if ignore_submodules and self._scripts["status_ignoring_submodules"]:
            self._record("status", arguments)
            ignoring: str = self._scripted("status_ignoring_submodules")
            return ignoring
        if self.statuses is not None and str(worktree) in self.statuses:
            self._record("status", arguments)
            return self.statuses[str(worktree)]
        self._record("status", arguments)
        answer: str = self._scripted("status")
        return answer

    def stage(self, worktree: Path, pathspec: str | None = None) -> None:
        self._answer("stage", (worktree, pathspec))

    def ignored(self, worktree: Path, paths: Sequence[str]) -> frozenset[str]:
        answer: frozenset[str] = self._answer("ignored", (worktree, tuple(paths)))
        return answer

    def commit(self, worktree: Path, message: str, workdir: str | None = None) -> str | None:
        # `workdir` joins the recorded call only when the caller passed one — every existing
        # `.called("commit")` unpacking (a dozen tests outside this story's scope: `agent.py`'s
        # WIP/prepare commits, `run_files.py`'s spec edit) keeps its `(worktree, message)`
        # shape unchanged, and only an H2 test that scripts a `workdir` sees the third element
        # (H2, 2026-09-23).
        arguments = (worktree, message) if workdir is None else (worktree, message, workdir)
        answer: str | None = self._answer("commit", arguments)
        # a commit with `MERGE_HEAD` present is the merge commit: git concludes the merge
        self._concluded = True
        return answer

    def diff_names(self, worktree: Path, from_sha: str) -> tuple[str, ...]:
        answer: tuple[str, ...] = self._answer("diff_names", (worktree, from_sha))
        return answer

    def diff_changes(self, worktree: Path, from_sha: str, to_sha: str) -> tuple[Change, ...]:
        if self.changes is not None and str(worktree) in self.changes:
            self._record("diff_changes", (worktree, from_sha, to_sha))
            return self.changes[str(worktree)]
        answer: tuple[Change, ...] = self._answer("diff_changes", (worktree, from_sha, to_sha))
        return answer

    def diff(self, worktree: Path, from_sha: str, path: str) -> str:
        answer: str = self._answer("diff", (worktree, from_sha, path))
        return answer

    def push(
        self, worktree: Path, branch: str, set_upstream: bool, workdir: str | None = None
    ) -> str | None:
        # Same rule as `commit`: `workdir` joins the recorded call only when given, so every
        # existing `.called("push")` unpacking keeps its `(worktree, branch, upstream)` shape
        # (H2, 2026-09-23).
        arguments = (
            (worktree, branch, set_upstream)
            if workdir is None
            else (worktree, branch, set_upstream, workdir)
        )
        answer: str | None = self._answer("push", arguments)
        return answer

    # ── the submodule half (H1) ──────────────────────────────────────────────

    def submodule_update(self, worktree: Path, *, recursive: bool = True) -> tuple[str, ...]:
        """Recorded as `(worktree,)` for the default, `(worktree, False)` for a shallow one."""
        arguments = (worktree,) if recursive else (worktree, False)
        answer: tuple[str, ...] = self._answer("submodule_update", arguments)
        return answer

    def submodule_path(self, worktree: Path, workdir: str) -> str | None:
        """The read-only probe (H6). `RESOLVES` echoes the asked-for workdir, normalised the
        way the adapter normalises what git listed; any other scripted entry is answered as
        it stands, which is how a test asks for the park."""
        answer: str | None = self._answer("submodule_path", (worktree, workdir))
        return str(PurePosixPath(workdir)) if answer == RESOLVES else answer

    def submodule_checkout(
        self, worktree: Path, workdir: str, branch: str, base: str | None = None
    ) -> str | None:
        answer: str | None = self._answer("submodule_checkout", (worktree, workdir, branch, base))
        return answer

    def submodule_default_branch(self, worktree: Path, workdir: str) -> str | None:
        answer: str | None = self._answer("submodule_default_branch", (worktree, workdir))
        return answer

    def head_sha(self, path: Path) -> str | None:
        if self.heads is not None and str(path) in self.heads:
            self._record("head_sha", (path,))
            script = self.heads[str(path)]
            index = min(self._head_used.get(str(path), 0), len(script) - 1)
            self._head_used[str(path)] = index + 1
            answered: str | None = script[index]
            return answered
        answer: str | None = self._answer("head_sha", (path,))
        return answer

    def remove_worktree(self, base: Path, path: Path) -> None:
        self._answer("remove_worktree", (base, path))

    def delete_branch(self, base: Path, branch: str) -> None:
        self._answer("delete_branch", (base, branch))

    # ── the script ───────────────────────────────────────────────────────────

    def _record(self, method: str, arguments: tuple[Any, ...]) -> None:
        """Every call is logged and every call costs time, scripted or answered by a map."""
        self.calls.append((method, arguments))
        if self.clock is not None:
            self.clock.advance(self.seconds)

    def _answer(self, method: str, arguments: tuple[Any, ...]) -> Any:
        self._record(method, arguments)
        return self._scripted(method)

    def _scripted(self, method: str) -> Any:
        """The next entry of one script, without recording a call.

        Split out of `_answer` (H7, 2026-09-24) for the one method whose answer may come from
        a script named differently from the call it logs: `status(ignore_submodules=True)` is
        still a `status` call in the log.
        """
        script = self._scripts[method]
        index = min(self._used[method], len(script) - 1)
        self._used[method] = index + 1
        answer = script[index]
        if isinstance(answer, BaseException):
            raise answer
        return answer

    def called(self, method: str) -> list[tuple[Any, ...]]:
        """The arguments every call to one method was made with."""
        return [arguments for name, arguments in self.calls if name == method]


def _remote_ref(branch: str, sha: str | None) -> RemoteRef | None:
    """What `ls_remote` answers for a mapped branch: the full ref name, or nothing."""
    if sha is None:
        return None
    return RemoteRef(ref=f"refs/heads/{branch}", sha=sha)
