"""The rows that remove an issue's working folder validate and plan with no new input
(issue #128, D-7); the removal command carries its guard against a path the base holds.

The Template is this test's own, with the issue templates' input shape and the three rows
that follow `pr`; it is never a shipped `templates/*.yaml` (hard rule 6). The shipped files
are covered by the invariants of `test_shipped_smoke.py`.
"""

from __future__ import annotations

import yaml

from orchestrator.application.templates.plan import plan_run
from orchestrator.application.templates.plan_model import ResolvedTree
from orchestrator.application.templates.validate import validate
from tests.unit.application.templates import plan_fixtures
from tests.unit.fakes.templates import FakeTemplateVersionRepository

ISSUE = 128
FOLDER = "_bmad-output/issues/128"
BRANCH = "fix/issue-128"

TEMPLATE = """name: issue-folder-removal-plan
version: 1
inputs:
  project:      { type: project,    required: true }
  repository:   { type: repository, required: true }
  base_branch:  { type: string,     required: true }
  branch:       { type: string,     required: true }
  issue:        { type: number,     required: true }
  issue_folder: { type: path,       required: true }
  merge:        { type: enum, values: [auto, manual], default: auto }
  merge_method: { type: enum, values: [merge, squash, rebase], default: merge }
steps:
  - id: checkout
    uses: git.worktree
    with: { base: "{{base_branch}}", branch: "{{branch}}", mode: attach }
    gate: deterministic

  - id: push
    role: deterministic
    uses: git.push
    with: { branch: "{{branch}}" }
    retry: { max: 1, sync_first: true }
    gate: deterministic

  - id: pr
    role: deterministic
    uses: pr.open
    with:
      branch: "{{branch}}"
      base: "{{base_branch}}"
      body_file: "{{issue_folder}}/PR.md"
      closes: "{{issue}}"
    gate: deterministic

  # The working folder leaves the branch in its last commit, after `pr` has read PR.md, so
  # the merged tree never holds it; the earlier commits of the branch still do. A path the
  # base branch already holds is never this Run's working folder: a slip in `issue_folder`
  # (`docs`, `_bmad-output`) stops here rather than deleting a directory that the next rows
  # would commit, push and merge. The base is compared without regard to letter case: on a
  # case-insensitive disk `rm -rf docs` deletes `Docs/`. A `.git` part or a symbolic link on
  # the way is refused too.
  - id: remove-folder
    role: deterministic
    run: >-
      v='{{issue_folder}}'; b='origin/{{base_branch}}'; f=$v;
      while :; do case "$f" in */) f=${f%/};; *) break;; esac; done;
      case "/$f/" in *//*|*/./*|*/../*|*/.git/*) printf 'remove-folder: issue_folder is "%s",
      which is not a relative path of plain folder names; nothing removed\\n' "$v" >&2; exit 1;;
      esac;
      p=; rest=$f/; while [ -n "$rest" ]; do p=$p${rest%%/*}; rest=${rest#*/};
      if [ -L "$p" ]; then printf 'remove-folder: %s passes through a symbolic link; nothing
      removed\\n' "$v" >&2; exit 1; fi; p=$p/; done;
      git rev-parse --verify --quiet "$b^{commit}" >/dev/null || { printf 'remove-folder: %s is
      unknown in this worktree; nothing removed\\n' "$b" >&2; exit 1; };
      if git cat-file -e "$b:$f" 2>/dev/null || git ls-tree -r --name-only "$b" | F=$f awk
      'BEGIN { f = tolower(ENVIRON["F"]); n = length(f) } { p = tolower($0); if (p == f
      || substr(p, 1, n + 1) == f "/") { found = 1; exit } } END { exit !found }'; then
      printf 'remove-folder: %s exists on %s; it is not the working folder of this Run, nothing
      removed\\n' "$v" "${b#origin/}" >&2; exit 1; fi;
      rm -rf -- "$f"
    timeout_min: 5
    gate: deterministic

  - id: commit-removal
    role: deterministic
    uses: git.commit
    with: { message: "chore: remove the working folder of issue #{{issue}} (orchestrator)" }
    gate: deterministic

  - id: push-removal
    role: deterministic
    uses: git.push
    with: { branch: "{{branch}}" }
    retry: { max: 1, sync_first: true }
    gate: deterministic

  - id: merge
    role: deterministic
    uses: pr.merge
    with:
      branch: "{{branch}}"
      mode: "{{merge}}"
      base: "{{base_branch}}"
      method: "{{merge_method}}"
    gate: deterministic
"""


def planned_removal(folder: str, base: str) -> str:
    """The `remove-folder` command this fixture plans: its folded `run:` as one line, the
    inputs substituted as text. `test_issue_folder_removal_commit.py` runs it in a real shell
    (review of #128, 2027-01-02)."""
    steps = yaml.safe_load(TEMPLATE)["steps"]
    run = next(str(step["run"]) for step in steps if step["id"] == "remove-folder")
    return run.replace("{{issue_folder}}", folder).replace("{{base_branch}}", base)


def test_the_removal_rows_validate_and_plan_with_no_new_input() -> None:
    result = validate(TEMPLATE, templates=FakeTemplateVersionRepository([]))

    assert list(result.errors) == []
    assert result.unvalidated == ()
    assert result.template is not None
    plan = plan_run(
        ResolvedTree(root=result.template, callees=()),
        plan_fixtures.inputs(values={"branch": BRANCH, "issue": ISSUE, "issue_folder": FOLDER}),
        git=plan_fixtures.repo_init_git(),
        base_dir=plan_fixtures.BASE,
        bmad_version=plan_fixtures.BMAD_VERSION,
    )
    rows = {row.path: row for row in plan.rows}

    assert rows["remove-folder"].kind == "shell"
    assert rows["remove-folder"].with_resolved["command"] == planned_removal(
        FOLDER, plan_fixtures.BASE_BRANCH
    )
    assert rows["commit-removal"].kind == "git.commit"
    assert rows["commit-removal"].with_resolved["message"] == (
        f"chore: remove the working folder of issue #{ISSUE} (orchestrator)"
    )
    assert rows["push-removal"].kind == "git.push"
    assert rows["push-removal"].with_resolved["branch"] == BRANCH
    assert rows["push-removal"].with_resolved["retry"] == {"max": 1, "sync_first": True}
    order = [row.path for row in sorted(plan.rows, key=lambda row: row.seq)]
    assert order.index("pr") < order.index("remove-folder") < order.index("commit-removal")
    assert order.index("commit-removal") < order.index("push-removal") < order.index("merge")
