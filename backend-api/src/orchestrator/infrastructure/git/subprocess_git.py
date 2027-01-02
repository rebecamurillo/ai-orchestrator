"""The `Git` adapter: the only module in this system that starts a git process.

**How the credential reaches git, and nowhere else (AD-5, hard rule 5).** Git already has an
interface for asking a program for a credential — `GIT_ASKPASS` — and that is the one this
adapter uses. The token is put in a single private environment variable of a single
subprocess; `askpass.sh` echoes it when git asks. It is never an argument, never in a URL,
never in a git config and never written to a file, so it cannot end up in `ps` output, in a
remote URL under `WORK_DIR`, or in anything this process stores.

**The environment is built, not inherited.** A git hook or a credential helper started by
one of these commands sees `PATH`, an empty `HOME`, and the four variables below — not the
backend's own environment, which holds `ORCHESTRATOR_SECRET_KEY`, `DATABASE_URL` and the
gateway keys. `HOME` points at a private empty directory so no user `.gitconfig` can rewrite
a URL or install a helper under this process, and `GIT_CONFIG_NOSYSTEM=1` does the same for
`/etc/gitconfig`. `-c credential.helper=` on every invocation clears any helper that a config
this adapter did not read might still name, and `GIT_TERMINAL_PROMPT=0` means a command that
would have waited for a human fails instead of hanging.

**`askpass.sh` is copied, not executed in place.** A wheel install does not preserve an
executable bit and the package directory may be read-only, so the script is copied once per
adapter into a 0700 file in a private temporary directory.

**Every failure is a `GitError` whose output is redacted**, and a command that outlives its
timeout is a failure with `timeout after {n} s` followed by whatever it wrote — not a process
group left running (`group_process.py`) and not an exception the caller cannot report.

**A stalled transfer fails on git's own terms first** (issue #50). A command that moves
objects carries `http.lowSpeedLimit` / `http.lowSpeedTime`, so an HTTPS transfer that stays
under the rate fails with git's message well inside the timeout. `-c` reaches the clones
`git submodule` starts through `GIT_CONFIG_PARAMETERS`. It aborts; nothing here retries
(hard rule 7). A `url` and a `default_branch` are values the Operator
typed, so they are passed after `--`: without it a value beginning with `-` would be read as
a git option rather than as the operand it is.
"""

from __future__ import annotations

import os
import shutil
import tempfile
import time
import weakref
from pathlib import Path

from orchestrator.domain.ports.git import CloneResult, GitError, RemoteRef
from orchestrator.infrastructure.git.analysis import AnalysisCommands
from orchestrator.infrastructure.git.catch_up import divergent_branch
from orchestrator.infrastructure.git.commit_blocker import CommitBlockerMixin
from orchestrator.infrastructure.git.group_process import GroupTimedOut, run_in_group
from orchestrator.infrastructure.git.ignored import IgnoredPathsMixin
from orchestrator.infrastructure.git.remote_branches import RemoteBranchesMixin
from orchestrator.infrastructure.git.submodules import SubmoduleCommands
from orchestrator.infrastructure.git.worktrees import WorktreeCommands
from orchestrator.infrastructure.redact import redact

#: How long any one git command may take before it is a failed line.
TIMEOUT_SECONDS = 120

#: The exit code reported for a command that never exited.
TIMEOUT_EXIT_CODE = -1

#: git's own abort for a stalled HTTP(S) transfer: under this many bytes a second for this
#: many seconds is a failure. Constants, as `TIMEOUT_SECONDS` is.
LOW_SPEED_LIMIT_BYTES = 1000
LOW_SPEED_TIME_SECONDS = 30
LOW_SPEED = (
    "-c",
    f"http.lowSpeedLimit={LOW_SPEED_LIMIT_BYTES}",
    "-c",
    f"http.lowSpeedTime={LOW_SPEED_TIME_SECONDS}",
)

#: The subcommands that move objects. `ls-remote` reads refs only and stays as it was.
TRANSFERS = frozenset({"clone", "fetch", "pull", "push", "submodule"})

#: The global options this adapter passes that take the next argument as their value.
VALUED_OPTIONS = frozenset({"-C", "-c"})

#: The variable `askpass.sh` reads, and the only place the token exists at run time.
ASKPASS_TOKEN_VAR = "ORCHESTRATOR_GIT_TOKEN"
ASKPASS_NAME = "askpass.sh"

#: `rwx` for the owner and nothing for anyone else: git runs it, no other user reads it.
ASKPASS_MODE = 0o700

#: Where a base clone's origin refs live, and the ref namespace `read_file` prefers.
ORIGIN = "origin"
REMOTE_REFSPEC = "+refs/heads/*:refs/remotes/origin/*"

#: The namespace a branch lives in on a remote. `git ls-remote <url> main` is a *pattern*
#: match on slash boundaries, so it answers for `refs/tags/main` and for
#: `refs/heads/release/main` as readily as for the branch — `--heads` rules out the first
#: and comparing against this exact name rules out the second.
HEADS_NAMESPACE = "refs/heads/"
HEADS_ONLY = "--heads"

#: Ends git's option parsing. `url` and `default_branch` are typed by the Operator, and a
#: value beginning with `-` would otherwise be read as an option rather than an operand.
END_OF_OPTIONS = "--"

#: A `PATH` for the case where this process has none; `git` still has to be findable.
FALLBACK_PATH = "/usr/local/bin:/usr/bin:/bin"

#: What a clone leaves behind, and what `base_exists` looks for.
GIT_DIRECTORY = ".git"

#: What `-z` separates paths with, so that a path never has to be unquoted to be used.
NUL = "\0"


#: Not a typed `Settings` field (AD-20 governs an application *setting*; this is neither —
#: it is an environment passthrough, exactly like `PATH` two lines below). e2e-only (story
#: H5, 2026-09-23): `git submodule update --init` refuses the `file` transport for the
#: clones it starts (CVE-2022-39253) even though a direct `git clone file://…` — what every
#: other e2e fixture already does — is always allowed; the hub-Run journey's fixture needs a
#: hub *and* its member submodules over `file://` inside the disposable e2e stack.
#: `docker-compose.e2e.yml` sets this for `backend-api`; `docker-compose.yml` and every real
#: deployment's `.env` never do, so a production instance keeps the CVE guard exactly as git
#: ships it — nothing here relaxes `protocol.file.allow` on its own account.
GIT_ALLOW_PROTOCOL_VAR = "GIT_ALLOW_PROTOCOL"


def command_environment(askpass: Path, home: Path, token: str) -> dict[str, str]:
    """The whole environment a git command runs in. Nothing here is inherited but `PATH`,
    and — only when the process's own environment sets it — `GIT_ALLOW_PROTOCOL`.

    Built rather than copied so that no other secret this process holds can reach a hook, a
    helper or a filter that a git command starts.
    """
    environment = {
        # `.get(name, default)` would hand back the empty string when PATH is set but
        # empty, and every command would then fail to find `git` at all
        "PATH": os.environ.get("PATH") or FALLBACK_PATH,
        # a private, empty HOME: no user .gitconfig, no credential store, no url.insteadOf
        "HOME": str(home),
        "GIT_TERMINAL_PROMPT": "0",
        "GIT_CONFIG_NOSYSTEM": "1",
        "GIT_ASKPASS": str(askpass),
        ASKPASS_TOKEN_VAR: token,
    }
    allowed = os.environ.get(GIT_ALLOW_PROTOCOL_VAR)
    if allowed:
        environment[GIT_ALLOW_PROTOCOL_VAR] = allowed
    return environment


def network_options(arguments: tuple[str, ...]) -> tuple[str, ...]:
    """`LOW_SPEED` when the subcommand moves objects, else nothing."""
    index = 0
    while index < len(arguments) and arguments[index] in VALUED_OPTIONS:
        index += 2
    if index < len(arguments) and arguments[index] in TRANSFERS:
        return LOW_SPEED
    return ()


def timeout_output(seconds: int, written: str) -> str:
    """The timeout line, then what the command wrote before it was stopped."""
    line = f"timeout after {seconds} s"
    return f"{line}\n{written.strip()}" if written.strip() else line


def tree_bytes(root: Path) -> int:
    """How much a clone wrote, reported by line 2 of the check."""
    return sum(path.stat().st_size for path in root.rglob("*") if path.is_file())


def discard_partial_clone(dest: Path, *, existed: bool) -> None:
    """Remove what a failed clone left, and only that.

    A clone the timeout killed leaves a half-made directory behind. `base_exists` would then
    report it as a base clone, and every check after this one would fetch into something
    that is not a repository — with no path back, because a clone never runs again once a
    base is there.

    `existed` is why this is safe: a directory that was already there when the clone started
    is not this call's to delete. Deleting it would turn a failed clone into data loss, which
    is a worse outcome than the one being repaired.
    """
    if existed:
        return
    shutil.rmtree(dest, ignore_errors=True)


class SubprocessGit(
    AnalysisCommands,
    WorktreeCommands,
    SubmoduleCommands,
    RemoteBranchesMixin,
    IgnoredPathsMixin,
    CommitBlockerMixin,
):
    """The `Git` port over `git(1)`.

    The worktree, staging, commit and push half lives in `WorktreeCommands` and the submodule
    operations in `SubmoduleCommands` — one adapter split across three modules for the
    400-line cap, all sharing this class's `_run`, `_attempt` and `_remote`, and with them the
    whole AD-5 credential path described above. The submodule commands inherit it twice over:
    their own invocation runs in the built environment, and the clones and fetches `git
    submodule` spawns are child processes of that invocation (AD-14, 2026-09-23).
    """

    def __init__(self, token: str, timeout_seconds: int = TIMEOUT_SECONDS) -> None:
        self._token = token
        self._timeout = timeout_seconds
        directory = Path(tempfile.mkdtemp(prefix="orchestrator-git-"))
        self._home = directory / "home"
        self._home.mkdir()
        self._askpass = directory / ASKPASS_NAME
        self._askpass.write_text((Path(__file__).parent / ASKPASS_NAME).read_text())
        self._askpass.chmod(ASKPASS_MODE)
        # one adapter, one private directory, removed when the adapter is — the process
        # builds one of these at start-up, but a test builds one per case
        self._cleanup = weakref.finalize(self, shutil.rmtree, directory, True)

    # ── the port ─────────────────────────────────────────────────────────────

    def ls_remote(self, url: str, ref: str | None = None) -> RemoteRef | None:
        """Ask the remote for `HEAD`, or for one exact branch. No answer is `None`.

        A branch query is `--heads` plus an equality test on the ref that came back, because
        the operand is a glob pattern to git rather than a name: without both, `main` is
        answered by `refs/tags/main` and by `refs/heads/release/main`.
        """
        if ref is None:
            return self._first(self._run("ls-remote", END_OF_OPTIONS, url, "HEAD"))
        wanted = f"{HEADS_NAMESPACE}{ref}"
        answer = self._run("ls-remote", HEADS_ONLY, END_OF_OPTIONS, url, ref)
        for candidate in self._refs(answer):
            if candidate.ref == wanted:
                return candidate
        return None

    @staticmethod
    def _refs(answer: str) -> list[RemoteRef]:
        """`ls-remote`'s output: one `sha\tref` per line."""
        refs = []
        for line in answer.splitlines():
            sha, _, name = line.partition("\t")
            if sha.strip() and name.strip():
                refs.append(RemoteRef(ref=name.strip(), sha=sha.strip()))
        return refs

    def _first(self, answer: str) -> RemoteRef | None:
        refs = self._refs(answer)
        return refs[0] if refs else None

    def base_exists(self, dest: Path) -> bool:
        return (dest / GIT_DIRECTORY).is_dir()

    def clone_base(self, url: str, dest: Path) -> CloneResult:
        """The blobless, un-checked-out base clone (AD-14).

        `--no-checkout` because nothing reads a worktree here — Epic 4 adds one per Story —
        and `--filter=blob:none` because the check needs the history and one file, not every
        blob that was ever committed. A server that does not offer filtering warns and sends
        everything, which is a slower clone rather than a failed one.
        """
        dest.parent.mkdir(parents=True, exist_ok=True)
        existed = dest.exists()
        started = time.monotonic()
        try:
            self._run(
                "clone",
                "--no-checkout",
                "--filter=blob:none",
                END_OF_OPTIONS,
                url,
                str(dest),
            )
        except GitError:
            discard_partial_clone(dest, existed=existed)
            raise
        return CloneResult(seconds=time.monotonic() - started, bytes=tree_bytes(dest))

    def fetch_base(self, dest: Path, branch: str) -> None:
        """Bring every head up to date, then point HEAD at the branch a Run works from.

        No `--filter` here: a partial clone carries its filter in `remote.origin`, and
        passing one to a fetch in a clone that is *not* partial is an error rather than a
        no-op. HEAD is moved with `update-ref`, which touches no blob and needs no checkout.
        """
        self._run("-C", str(dest), "fetch", ORIGIN, REMOTE_REFSPEC)
        sha = self._attempt(
            "-C", str(dest), "rev-parse", "--verify", "--quiet", self._remote(branch)
        )
        if sha is not None:
            self._run("-C", str(dest), "update-ref", "HEAD", sha.strip())

    def branch_exists(self, dest: Path, branch: str) -> bool:
        rev = self._attempt(
            "-C", str(dest), "rev-parse", "--verify", "--quiet", self._remote(branch)
        )
        return rev is not None

    def read_file(self, dest: Path, ref: str, path: str) -> str | None:
        """One file's text at a ref, or `None` when the ref or the file is not there.

        The remote-tracking ref is preferred: a base clone is never checked out, so
        `origin/main` is what it holds and `main` may not exist as a local branch at all.
        """
        for candidate in (self._remote(ref), ref):
            text = self._attempt("-C", str(dest), "show", f"{candidate}:{path}")
            if text is not None:
                return text
        return None

    def list_files(self, dest: Path, ref: str, prefix: str) -> tuple[str, ...]:
        """Every path under `prefix` at a ref; `()` when the ref or the prefix is not there.

        `ls-tree -r` over the same two candidates `read_file` prefers, for the same reason:
        a base clone is never checked out. A prefix the tree does not hold is an empty
        answer with exit 0, and a ref it does not hold is a refusal `_attempt` turns into
        "not there" — so the two absences reach the caller as the same `()`. `prefix` is
        composed from a Template's own values, so it goes after `--`.

        **`-z`, not newlines.** Without it git *quotes* any path holding a non-ASCII byte —
        `"docs/4-3-caf\303\251.md"`, octal-escaped and wrapped in quotes — and the caller
        matching `{id}-*.md` against that would decide a finished Story had written no file
        and dispatch it again. `-z` writes each path raw, separated by NUL, so what comes
        back is the path the tree actually holds.
        """
        for candidate in (self._remote(ref), ref):
            listing = self._attempt(
                "-C",
                str(dest),
                "ls-tree",
                "-r",
                "-z",
                "--name-only",
                candidate,
                END_OF_OPTIONS,
                prefix,
            )
            if listing is not None:
                return tuple(path for path in listing.split(NUL) if path)
        return ()

    def divergent_branch(self, worktree: Path) -> str | None:
        return divergent_branch(self._attempt, worktree)

    # ── running one command ──────────────────────────────────────────────────

    def _remote(self, branch: str) -> str:
        return f"{ORIGIN}/{branch}"

    def _command(self, arguments: tuple[str, ...]) -> list[str]:
        """`credential.helper=` clears any helper a config this adapter did not read names."""
        return ["git", "-c", "credential.helper=", *arguments]

    def _run(self, *arguments: str) -> str:
        """One git command. A non-zero exit and a timeout are both a redacted `GitError`."""
        command = self._command((*network_options(arguments), *arguments))
        shown = redact(" ".join(command), self._token)
        try:
            completed = run_in_group(
                command,
                command_environment(self._askpass, self._home, self._token),
                self._timeout,
            )
        except GroupTimedOut as error:
            timed_out = GitError(
                command=shown,
                exit_code=TIMEOUT_EXIT_CODE,
                output=redact(timeout_output(self._timeout, error.output), self._token),
            )
            # what lets a row name the timeout rather than read it as a refusal
            timed_out.timeout_seconds = self._timeout
            raise timed_out from error
        if completed.returncode != 0:
            raise GitError(
                command=shown,
                exit_code=completed.returncode,
                output=redact(
                    (completed.stdout + completed.stderr).strip() or "no output", self._token
                ),
            )
        return completed.stdout

    def _attempt(self, *arguments: str) -> str | None:
        """The same command, where a non-zero exit means "not there" rather than "broken".

        A timeout still raises: a command that never finished says nothing about whether the
        ref or the file exists, and reporting it as absent would be a guess.
        """
        try:
            return self._run(*arguments)
        except GitError as error:
            if error.exit_code == TIMEOUT_EXIT_CODE:
                raise
            return None
