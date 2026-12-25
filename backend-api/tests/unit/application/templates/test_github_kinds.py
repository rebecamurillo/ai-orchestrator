"""`issue.read`, `pr.open`, `pr.merge` as the registry's consumers see them: validator, planner,
graph (owner request 2026-12-25, issue workflows).

The Template is this test's own fixture, never a shipped `templates/*.yaml` (hard rule 6).
"""

from __future__ import annotations

import pytest

from orchestrator.application.graph import build_template_graph
from orchestrator.application.steps import KIND_META
from orchestrator.application.templates.plan import plan_run
from orchestrator.application.templates.plan_model import ResolvedTree
from orchestrator.application.templates.validate import validate
from tests.unit.application.templates import plan_fixtures
from tests.unit.fakes.templates import FakeTemplateVersionRepository

ISSUE_NUMBER = 12
ISSUES = """name: issue-flow
version: 1
inputs:
  project:     { type: project,    required: true }
  repository:  { type: repository, required: true }
  base_branch: { type: string,     required: true }
  branch:      { type: string,     required: true }
  issue:       { type: number,     required: true }
  folder:      { type: path,       required: true }
  merge:       { type: enum, values: [auto, manual], default: auto }
  wait:        { type: number,     required: false, default: 90 }
steps:
  - id: checkout
    uses: git.worktree
    with: { base: "{{base_branch}}", branch: "{{branch}}" }
    gate: deterministic
  - id: issue
    uses: issue.read
    with: { number: "{{issue}}", path: "{{folder}}/issue.md", require_label: bug }
    gate: deterministic
  - id: pr
    uses: pr.open
    with:
      branch: "{{branch}}"
      base: "{{base_branch}}"
      body_file: "{{folder}}/PR.md"
      title: "fix #{{issue}}"
      closes: "{{issue}}"
    gate: deterministic
  - id: merge
    uses: pr.merge
    with:
      branch: "{{branch}}"
      mode: "{{merge}}"
      method: squash
      base: "{{base_branch}}"
      required: [unit, e2e]
      require_checks: true
      delete_branch: false
      wait_min: "{{wait}}"
    gate: deterministic
"""


def check(text: str):  # type: ignore[no-untyped-def]
    return validate(text, templates=FakeTemplateVersionRepository([]))


def test_the_three_kinds_are_deterministic_and_admit_their_keys() -> None:
    assert KIND_META["issue.read"].with_keys == {"number", "path", "require_label"}
    assert KIND_META["pr.open"].with_keys == {"branch", "base", "body_file", "title", "closes"}
    assert KIND_META["pr.merge"].with_keys == {
        "branch",
        "base",
        "mode",
        "method",
        "require_checks",
        "required",
        "delete_branch",
        "wait_min",
    }
    assert {KIND_META[k].gate_default for k in ("issue.read", "pr.open", "pr.merge")} == {
        "deterministic"
    }


def test_a_template_naming_the_kinds_validates_clean() -> None:
    result = check(ISSUES)

    assert list(result.errors) == []
    assert result.unvalidated == ()


@pytest.mark.parametrize(
    ("before", "after"),
    [
        ("require_label: bug", "labels: bug"),
        ('closes: "{{issue}}"', 'fixes: "{{issue}}"'),
        ('wait_min: "{{wait}}"', 'timeout: "{{wait}}"'),
    ],
)
def test_an_unknown_with_key_is_rejected(before: str, after: str) -> None:
    assert [record.reason for record in check(ISSUES.replace(before, after)).errors] == [
        "unknown key"
    ]


def test_the_graph_holds_three_deterministic_nodes() -> None:
    template = check(ISSUES).template
    assert template is not None

    graph = build_template_graph(template)
    nodes = {node.id: node for node in graph.nodes if node.id in {"issue", "pr", "merge"}}

    assert set(nodes) == {"issue", "pr", "merge"}
    assert {node.gate for node in nodes.values()} == {"deterministic"}
    assert not any(node.agent or node.human for node in nodes.values())


def test_the_plan_resolves_the_inputs_and_hands_the_pr_rows_the_runs_branch() -> None:
    template = check(ISSUES).template
    assert template is not None
    inputs = plan_fixtures.inputs(
        values={
            "branch": "fix/issue-12",
            "issue": ISSUE_NUMBER,
            "folder": "_bmad-output/issues/12",
        }
    )

    plan = plan_run(
        ResolvedTree(root=template, callees=()),
        inputs,
        git=plan_fixtures.repo_init_git(),
        base_dir=plan_fixtures.BASE,
        bmad_version=plan_fixtures.BMAD_VERSION,
    )
    rows = {row.path: row for row in plan.rows}

    fresh = rows["checkout"].with_resolved["branch"]
    assert fresh.startswith("fix/issue-12-")
    issue = rows["issue"].with_resolved
    assert (issue["number"], issue["path"], issue["require_label"]) == (
        ISSUE_NUMBER,
        "_bmad-output/issues/12/issue.md",
        "bug",
    )
    assert rows["pr"].with_resolved["branch"] == fresh
    assert rows["pr"].with_resolved["closes"] == ISSUE_NUMBER
    assert rows["pr"].with_resolved["title"] == "fix #12"
    merge = rows["merge"].with_resolved
    assert (merge["branch"], merge["wait_min"], merge["mode"]) == (fresh, 90, "auto")
    assert (merge["require_checks"], merge["delete_branch"]) == (True, False)
    assert "timeout_min" not in merge
