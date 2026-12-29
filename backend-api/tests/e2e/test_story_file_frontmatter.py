"""A done story file whose frontmatter does not load refuses the plan (issue #49, 2026-12-29).

The unit suite proves the rule over the fakes. What only the running stack settles: a real
origin holding `stories.yaml` and a `status: done` story file whose YAML does not load makes
pre-flight forbid the start with a `fail` line carrying the finding's code, makes `POST /runs`
answer 422 naming the story file, and `POST /spec-folders/validate` reports the same code for
the same files (AD-35). The Template is a fixture this file owns, saved under a unique name.
"""

from __future__ import annotations

from uuid import uuid4

import httpx
import pytest

from orchestrator.infrastructure.settings import Settings
from tests.e2e.test_clone_check import Fixtures, manifest_stating
from tests.e2e.test_run_creation import (
    BRANCH,
    HTTP_CREATED,
    HTTP_OK,
    RUNS,
    TEMPLATES,
    clone_check,
    create_project,
    create_repository,
    project_id_of,
    run_payload,
)

HTTP_UNPROCESSABLE = 422
SPEC_FOLDERS = "/api/v1/spec-folders/validate"
CODE = "spec-story-file-frontmatter-does-not-load"
REASON = "story file frontmatter does not load"

SPEC_FOLDER = "e1"
STORIES = f"{SPEC_FOLDER}/stories.yaml"
STORY_PATH = f"{SPEC_FOLDER}/stories/1-first.md"
STORIES_TEXT = '- {id: "1", title: First, description: d}\n'
#: `status: done`, then an unquoted `: ` inside a value on line 4, which PyYAML rejects.
UNPARSABLE_DONE = "---\nstatus: done\ndeferred:\n  - evidence: a: b\n---\n\n# A story\n"

LOOP = (
    "name: {name}\nversion: 1\ndescription: e2e story loop\n"
    "inputs:\n"
    "  project:     {{ type: project,    required: true }}\n"
    "  repository:  {{ type: repository, required: true }}\n"
    "  base_branch: {{ type: string,     required: true }}\n"
    "  spec_folder: {{ type: path,       required: true }}\n"
    "steps:\n"
    "  - id: stories\n"
    '    for_each: "{{{{spec_folder}}}}/stories.yaml"\n'
    "    as: story\n"
    "    steps:\n"
    "      - id: touch\n"
    "        uses: shell\n"
    "        with: {{ command: 'true' }}\n"
    "        gate: deterministic\n"
)

#: A bare origin whose `main` holds the manifest and the spec folder's files, given as
#: `path text` pairs after the directory, the name and the manifest.
MAKE_SPEC_ORIGIN = """
set -e
dir="$1"; name="$2"; manifest="$3"; shift 3
mkdir -p "$dir"
rm -rf "$dir/$name.git" "$dir/$name.seed"
git init --quiet --bare "$dir/$name.git"
git init --quiet --initial-branch=main "$dir/$name.seed"
cd "$dir/$name.seed"
git config user.email e2e@example.invalid
git config user.name e2e
mkdir -p _bmad/_config
printf '%s' "$manifest" > _bmad/_config/manifest.yaml
while [ "$#" -gt 1 ]; do
  mkdir -p "$(dirname "$1")"
  printf '%s' "$2" > "$1"
  shift 2
done
git add --all
git commit --quiet --message seed
git push --quiet "$dir/$name.git" main:main
git --git-dir="$dir/$name.git" symbolic-ref HEAD refs/heads/main
"""


class SpecOrigins(Fixtures):
    """`Fixtures`' two routes to a bare origin, seeded with a spec folder's files."""

    def make_with(self, manifest: str, files: dict[str, str]) -> str:
        name = str(uuid4())
        pairs = [part for path, text in files.items() for part in (path, text)]
        arguments = [str(self.directory), name, manifest, *pairs]
        here = ["sh", "-c", MAKE_SPEC_ORIGIN, "sh", *arguments]
        inside = ["docker", "compose", "exec", "-T", "backend-api", *here]
        if self._run(here, "on this host") or self._run(inside, "in the backend-api container"):
            return self.url(name)
        pytest.fail("no route to create an e2e spec origin: " + " | ".join(self.refusals))


@pytest.fixture(scope="module")
def settings(stack: str) -> Settings:
    return Settings()


@pytest.fixture
def repository_id(authenticated: httpx.Client, settings: Settings) -> str:
    origins = SpecOrigins(settings.work_dir)
    url = origins.make_with(
        manifest_stating(settings.bmad_version),
        {STORIES: STORIES_TEXT, STORY_PATH: UNPARSABLE_DONE, f"{SPEC_FOLDER}/SPEC.md": "# s\n"},
    )
    repository_id = create_repository(authenticated, create_project(authenticated), url)
    clone_check(authenticated, repository_id)
    return repository_id


@pytest.fixture
def loop_name(authenticated: httpx.Client) -> str:
    name = f"e2e-story-loop-{uuid4().hex}"
    response = authenticated.post(
        f"{TEMPLATES}/{name}/versions", json={"yaml": LOOP.format(name=name)}
    )
    assert response.status_code == HTTP_CREATED, response.text
    return name


def payload(authenticated: httpx.Client, name: str, repository_id: str) -> dict[str, object]:
    return run_payload(
        name,
        repository_id,
        project_id=project_id_of(authenticated, repository_id),
        inputs={"spec_folder": SPEC_FOLDER},
    )


def test_preflight_forbids_the_start_with_a_fail_line_naming_the_story_file(
    authenticated: httpx.Client, repository_id: str, loop_name: str
) -> None:
    response = authenticated.post(
        f"{RUNS}/preflight", json=payload(authenticated, loop_name, repository_id)
    )

    assert response.status_code == HTTP_OK, response.text
    body = response.json()
    assert body["start_allowed"] is False, body
    assert body["plan_error"]["reason"] == REASON, body
    assert STORY_PATH in body["plan_error"]["item"], body
    assert "line 4" in body["plan_error"]["item"], body
    coded = [line for line in body["lines"] if line["status"] == "fail" and line["code"] == CODE]
    # A list-file finding is shown on its list's line and on `what will run`.
    checks = {line["check"] for line in coded}
    assert "what will run" in checks, body["lines"]
    assert checks <= {"stories.yaml", "what will run"}, body["lines"]
    assert any(STORY_PATH in line["text"] for line in coded), coded
    assert body["rows"] is None, body


def test_creating_the_run_is_a_422_naming_the_story_file(
    authenticated: httpx.Client, repository_id: str, loop_name: str
) -> None:
    response = authenticated.post(RUNS, json=payload(authenticated, loop_name, repository_id))

    assert response.status_code == HTTP_UNPROCESSABLE, response.text
    (error,) = response.json()["errors"]
    assert error["reason"] == REASON
    assert error["code"] == CODE
    assert error["template"] == loop_name
    assert error["path"] == f"1: {STORY_PATH} line 4"


def test_the_spec_folder_check_reports_the_same_code_for_the_same_files(
    authenticated: httpx.Client,
) -> None:
    files = {
        "epics.yaml": f"- {{id: e1, title: One, branch: {BRANCH}, spec_folder: {SPEC_FOLDER}}}\n",
        STORIES: STORIES_TEXT,
        f"{SPEC_FOLDER}/SPEC.md": "# s\n",
        STORY_PATH: UNPARSABLE_DONE,
    }

    response = authenticated.post(SPEC_FOLDERS, json={"files": files})

    assert response.status_code == HTTP_OK, response.text
    (finding,) = response.json()["findings"]
    assert finding["code"] == CODE
    assert finding["path"] == STORY_PATH
