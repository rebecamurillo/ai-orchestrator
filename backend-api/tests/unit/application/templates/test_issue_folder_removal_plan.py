"""The rows that remove an issue's working folder validate and plan with no new input
(issue #128, D-7).

The Template is this test's own, with the issue templates' input shape and the three rows
that follow `pr`; it is never a shipped `templates/*.yaml` (hard rule 6). The shipped files
are covered by the invariants of `test_shipped_smoke.py`.
"""

from __future__ import annotations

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
  # the merged tree never holds it; the earlier commits of the branch still do.
  - id: remove-folder
    role: deterministic
    run: "rm -rf -- '{{issue_folder}}'"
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
    assert rows["remove-folder"].with_resolved["command"] == f"rm -rf -- '{FOLDER}'"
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
