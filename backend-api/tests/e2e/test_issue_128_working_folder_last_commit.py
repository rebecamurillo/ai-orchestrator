"""Issue #128 AC-4 over the wire: the fix branch's last commit drops the working folder and
nothing else, against the running stack and real git.

A Run of this module's own Template (hard rule 6) changes a file outside the folder, writes a
working folder, commits and pushes both, then removes the folder, commits with the fixed
removal message and pushes again — the issue templates' tail up to their merge row, with the
same guarded `remove-folder` command on a folder the base branch lacks. `pr.open`
and `pr.merge` need GitHub, which the disposable stack has none of; the integration driver
`tests/unit/test_issue_folder_removal_rows.py` covers them (AC-2, AC-3, AC-5 to AC-7). The
bare origin is read where the backend sees the work volume.
"""

from __future__ import annotations

from collections.abc import Iterator
from uuid import uuid4

import httpx
import pytest

from orchestrator.infrastructure.settings import Settings
from tests.e2e.test_attach_catch_up import PUSH_FILE
from tests.e2e.test_clone_check import Fixtures, manifest_stating
from tests.e2e.test_conversation_stop import detail_of
from tests.e2e.test_initiatives import in_stack
from tests.e2e.test_run_creation import (
    RUNS,
    TEMPLATES,
    clone_check,
    create_project,
    create_repository,
    run_payload,
)
from tests.e2e.test_signals import signal, wait_for

HTTP_CREATED = 201
TERMINAL = {"done", "failed", "cancelled", "needs_you"}
ENDED = {"done", "failed", "cancelled"}
FILE_SCHEME = "file://"
SEEDED = "seeded.txt"
CHANGED = "src/fix.txt"
FOLDER = "work/issues/128/"
FOLDER_FILES = (
    "work/issues/128/issue.md",
    "work/issues/128/PR.md",
    "work/issues/128/.auto/e2e.md",
)
REMOVAL = "chore: remove the working folder of issue #128 (orchestrator)"

TEMPLATE = (
    "name: {name}\nversion: 1\ndescription: e2e issue 128 working folder last commit\n"
    "inputs:\n"
    "  project:     {{ type: project,    required: true }}\n"
    "  repository:  {{ type: repository, required: true }}\n"
    "  base_branch: {{ type: string,     required: true }}\n"
    "steps:\n"
    "  - id: checkout\n"
    "    uses: git.worktree\n"
    "    with: {{ base: '{{{{base_branch}}}}', branch: '{branch}', mode: attach }}\n"
    "    gate: deterministic\n"
    "  - id: change\n"
    "    run: 'mkdir -p src && echo fixed > src/fix.txt'\n"
    "    timeout_min: 5\n"
    "    gate: deterministic\n"
    "  - id: notes\n"
    "    run: >-\n"
    "      mkdir -p work/issues/128/.auto && echo issue > work/issues/128/issue.md\n"
    "      && echo '# Fix' > work/issues/128/PR.md\n"
    "      && echo 'status: done' > work/issues/128/.auto/e2e.md\n"
    "    timeout_min: 5\n"
    "    gate: deterministic\n"
    "  - id: commit\n"
    "    uses: git.commit\n"
    "    with: {{ message: 'fix: issue #128 (orchestrator)' }}\n"
    "    gate: deterministic\n"
    "  - id: push\n"
    "    uses: git.push\n"
    "    with: {{ branch: '{branch}' }}\n"
    "    retry: {{ max: 1, sync_first: true }}\n"
    "    gate: deterministic\n"
    "  - id: remove-folder\n"
    "    run: >-\n"
    "      v='work/issues/128'; b='origin/{{{{base_branch}}}}'; f=$v;\n"
    '      while :; do case "$f" in */) f=${{f%/}};; *) break;; esac; done;\n'
    '      case "/$f/" in *//*|*/./*|*/../*|*/.git/*) printf \'remove-folder:\n'
    '      issue_folder is "%s", which is not a relative path of plain folder names;\n'
    '      nothing removed\\n\' "$v" >&2; exit 1;; esac;\n'
    '      p=; rest=$f/; while [ -n "$rest" ]; do p=$p${{rest%%/*}}; rest=${{rest#*/}};\n'
    '      if [ -L "$p" ]; then printf \'remove-folder: %s passes through a symbolic\n'
    '      link; nothing removed\\n\' "$v" >&2; exit 1; fi; p=$p/; done;\n'
    '      git rev-parse --verify --quiet "$b^{{commit}}" >/dev/null || {{ printf\n'
    "      'remove-folder: %s is unknown in this worktree; nothing removed\\n' \"$b\" >&2;\n"
    "      exit 1; }};\n"
    '      if git cat-file -e "$b:$f" 2>/dev/null || git ls-tree -r --name-only "$b"\n'
    '      | F=$f awk \'BEGIN {{ f = tolower(ENVIRON["F"]); n = length(f) }}\n'
    '      {{ p = tolower($0); if (p == f || substr(p, 1, n + 1) == f "/")\n'
    "      {{ found = 1; exit }} }} END {{ exit !found }}'; then\n"
    "      printf 'remove-folder: %s exists on %s; it is not the working folder of this\n"
    '      Run, nothing removed\\n\' "$v" "${{b#origin/}}" >&2; exit 1; fi;\n'
    '      rm -rf -- "$f"\n'
    "    timeout_min: 5\n"
    "    gate: deterministic\n"
    "  - id: commit-removal\n"
    "    uses: git.commit\n"
    "    with: {{ message: '{removal}' }}\n"
    "    gate: deterministic\n"
    "  - id: push-removal\n"
    "    uses: git.push\n"
    "    with: {{ branch: '{branch}' }}\n"
    "    retry: {{ max: 1, sync_first: true }}\n"
    "    gate: deterministic\n"
)

#: Read the bare origin `$1`: the rest are the git command's arguments, one word each.
READ_ORIGIN = 'origin="$1"; shift; git --git-dir="$origin" "$@"'


def ended(client: httpx.Client, run_id: str) -> None:
    """Cancel the Run and wait until it has ended: a Run parked `needs_you`, or still walking,
    holds one of the stack's `MAX_ACTIVE_RUNS` slots (2 in CI). A Run already ended refuses the
    signal, so its answer is not read."""
    signal(client, run_id, "cancel", confirm=True)
    wait_for(client, run_id, ENDED)


@pytest.fixture(scope="module")
def settings(stack: str) -> Settings:
    return Settings()


@pytest.fixture(scope="module")
def api(stack: str, bearer: dict[str, str]) -> Iterator[httpx.Client]:
    with httpx.Client(base_url=stack, headers=bearer, timeout=10.0) as client:
        yield client


def test_ac4_the_last_commit_removes_only_the_working_folder(
    api: httpx.Client, settings: Settings
) -> None:
    """AC-4 (R-1, R-3): HEAD holds no folder and the fixed message; HEAD~1 holds the folder."""
    project_id = create_project(api)
    url = Fixtures(settings.work_dir).make(manifest_stating(settings.bmad_version))
    origin = url.removeprefix(FILE_SCHEME)
    branch = f"e2e-issue-128-{uuid4().hex[:8]}"
    in_stack(PUSH_FILE, origin, branch, SEEDED)
    repository_id = create_repository(api, project_id, url)
    clone_check(api, repository_id)
    name = f"e2e-issue-128-{uuid4().hex}"
    text = TEMPLATE.format(name=name, branch=branch, removal=REMOVAL)
    saved = api.post(f"{TEMPLATES}/{name}/versions", json={"yaml": text})
    assert saved.status_code == HTTP_CREATED, saved.text
    response = api.post(RUNS, json=run_payload(name, repository_id, project_id=project_id))
    assert response.status_code == HTTP_CREATED, response.text
    run_id = str(response.json()["run"]["id"])

    try:
        wait_for(api, run_id, TERMINAL)
        detail = detail_of(api, run_id)
    finally:
        ended(api, run_id)

    assert detail["run"]["status"] == "done", detail
    head = in_stack(READ_ORIGIN, origin, "ls-tree", "-r", "--name-only", branch).split()
    assert not [path for path in head if path.startswith(FOLDER)], head
    assert {SEEDED, CHANGED} <= set(head), head
    subject = in_stack(READ_ORIGIN, origin, "log", "-1", "--format=%s", branch).strip()
    assert subject == REMOVAL
    parent = in_stack(READ_ORIGIN, origin, "ls-tree", "-r", "--name-only", f"{branch}~1").split()
    assert set(FOLDER_FILES) <= set(parent), parent
    changed_at_head = in_stack(READ_ORIGIN, origin, "rev-parse", f"{branch}:{CHANGED}").strip()
    changed_before = in_stack(READ_ORIGIN, origin, "rev-parse", f"{branch}~1:{CHANGED}").strip()
    assert changed_at_head == changed_before
    removed = in_stack(READ_ORIGIN, origin, "diff", "--name-only", f"{branch}~1", branch).split()
    assert sorted(removed) == sorted(FOLDER_FILES), removed
