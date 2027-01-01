"""The harness CLI layer survives a source change (issue #148, 2027-01-01).

The three `npm install`s of the harness CLIs make a layer of about 4 GB. When it came after
`COPY backend-api/ ./`, every edited source file re-ran it: one Run that ran `make e2e` a few
times wrote it six times in 22 minutes. The layer may depend only on what the install reads —
`scripts/harness/` and the three pin ARGs — and the operator skills, which the same verb
used to copy, are installed in a cheap layer of their own after `COPY ia-agents-skills`.

What is asserted here is textual (the image is not built in `make test`) plus the two new
verbs run on scratch folders with a stub `npm`, so no test reaches the registry.
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
from pathlib import Path

import pytest

from tests.unit.conftest import REPO_ROOT
from tests.unit.test_dockerfiles import code, dockerfile

HARNESSES = ("claude", "codex", "opencode")
PINS = ("CLAUDE_CODE_VERSION", "CODEX_VERSION", "OPENCODE_VERSION")
HARNESS_DIR = REPO_ROOT / "scripts" / "harness"

#: The skills directory each harness reads, relative to AGENT_HOME.
SKILLS_DIRS = {
    "claude": ".claude/skills",
    "codex": ".agents/skills",
    "opencode": ".config/opencode/skills",
}
PIN_VALUES = {"claude": "9.9.9", "codex": "9.9.9", "opencode": "9.9.9"}


def _instructions() -> list[str]:
    """The backend Dockerfile's instructions, one string each, comments and continuations aside."""
    joined = re.sub(r"\\\n", " ", code(dockerfile("backend-api")))
    return [line.strip() for line in joined.splitlines() if line.strip()]


def _index(instructions: list[str], predicate_text: str) -> int:
    return next(i for i, line in enumerate(instructions) if predicate_text in line)


def _cli_layer(instructions: list[str]) -> int:
    return _index(instructions, "claude.sh install-cli")


# ── the Dockerfile ───────────────────────────────────────────────────────────


def test_the_cli_layer_installs_every_harness_cli_and_seeds_the_volume() -> None:
    instructions = _instructions()
    layer = instructions[_cli_layer(instructions)]

    assert layer.startswith("RUN ")
    for harness in HARNESSES:
        assert f"scripts/harness/{harness}.sh install-cli" in layer
    assert "cp -a /opt/harness-image/. /opt/harness-cli/" in layer


def test_the_cli_layer_copies_no_skill() -> None:
    """The skills source is copied later; a skill edit must not re-run three npm installs."""
    instructions = _instructions()
    layer = instructions[_cli_layer(instructions)]

    assert "install-skills" not in layer
    assert "install_operator_skills" not in layer
    assert "ia-agents-skills" not in layer


def test_the_combined_install_verb_is_not_what_the_image_runs() -> None:
    """`install` is both halves in one; in the image it would tie the CLIs to the skills."""
    assert not re.search(r"\.sh install(\s|&|$)", code(dockerfile("backend-api")), re.MULTILINE)


def test_only_the_harness_scripts_are_copied_before_the_cli_layer() -> None:
    """Any other COPY above the layer would make its cache depend on that tree."""
    instructions = _instructions()
    before = instructions[: _cli_layer(instructions)]
    copies = [line for line in before if line.startswith("COPY ")]

    assert copies, "no COPY at all before the CLI layer"
    for line in copies:
        assert "--from=uv" in line or line.endswith("scripts/harness /app/scripts/harness"), line


@pytest.mark.parametrize(
    "source",
    [
        "backend-api/pyproject.toml",
        "backend-api/ ./",
        "templates /app/templates",
        "fixtures /app/fixtures",
        "ia-agents-skills /app/ia-agents-skills",
        "deploy /app/deploy",
    ],
)
def test_every_source_tree_is_copied_after_the_cli_layer(source: str) -> None:
    instructions = _instructions()

    assert _index(instructions, f"COPY --chown=agent:agent {source}") > _cli_layer(instructions)


def test_the_pins_are_declared_just_before_the_cli_layer() -> None:
    """A changed pin busts every RUN after its ARG: declared here, it re-runs no earlier layer."""
    instructions = _instructions()
    at = _cli_layer(instructions)

    assert instructions[at - 3 : at] == [f"ARG {pin}" for pin in PINS]
    assert [
        line for line in instructions if re.match(r"ARG (CLAUDE_CODE|CODEX|OPENCODE)_", line)
    ] == [f"ARG {pin}" for pin in PINS]


@pytest.mark.parametrize("harness", HARNESSES)
def test_the_skills_are_installed_after_the_skills_copy_as_agent(harness: str) -> None:
    instructions = _instructions()
    copy = _index(instructions, "COPY --chown=agent:agent ia-agents-skills /app/ia-agents-skills")
    skills = _index(instructions, f"scripts/harness/{harness}.sh install-skills")
    users = [line for line in instructions[:skills] if line.startswith("USER ")]

    assert skills > copy
    assert instructions[skills].startswith("RUN ")
    assert users[-1] == "USER agent"


# ── the two verbs ────────────────────────────────────────────────────────────


def _verb(
    harness: str, verb: str, tmp_path: Path, pin: str | None = None
) -> tuple[subprocess.CompletedProcess[str], list[str], Path, Path]:
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    npm_log = tmp_path / "npm.log"
    npm = bin_dir / "npm"
    npm.write_text(f'#!/bin/sh\necho "$*" >> "{npm_log}"\n')
    npm.chmod(0o755)
    skills_src = tmp_path / "ia-agents-skills"
    (skills_src / "demo-skill").mkdir(parents=True)
    (skills_src / "demo-skill" / "SKILL.md").write_text("---\nname: demo-skill\n---\n")
    home = tmp_path / "home"
    pin_name = PINS[HARNESSES.index(harness)]
    bash = shutil.which("bash")
    assert bash
    result = subprocess.run(  # fixed argv, no shell
        [bash, str(HARNESS_DIR / f"{harness}.sh"), verb],
        capture_output=True,
        text=True,
        check=False,
        env={
            "PATH": f"{bin_dir}:/usr/bin:/bin",
            "HOME": str(tmp_path),
            "AGENT_HOME": str(home),
            "HARNESS_PREFIX": str(tmp_path / "harness-cli"),
            "HARNESS_IMAGE_PREFIX": str(tmp_path / "harness-image"),
            "OPERATOR_SKILLS_SRC": str(skills_src),
            pin_name: pin if pin is not None else PIN_VALUES[harness],
        },
    )
    calls = npm_log.read_text().splitlines() if npm_log.exists() else []
    return result, calls, home, tmp_path / "harness-image"


needs_bash = pytest.mark.skipif(shutil.which("bash") is None, reason="bash not on PATH")


@needs_bash
@pytest.mark.parametrize("harness", HARNESSES)
def test_install_cli_installs_the_cli_into_the_image_prefix_and_no_skill(
    harness: str, tmp_path: Path
) -> None:
    result, calls, home, image = _verb(harness, "install-cli", tmp_path)

    assert result.returncode == 0, result.stderr
    assert len(calls) == 1
    argv = calls[0].split()
    assert argv[:2] == ["install", "-g"]
    assert argv[argv.index("--prefix") + 1] == str(image)
    assert argv[-1].endswith(f"@{PIN_VALUES[harness]}")
    assert not (home / SKILLS_DIRS[harness]).exists()
    assert not (home / SKILLS_DIRS[harness]).parent.joinpath("skills-manifest.json").exists()


@needs_bash
@pytest.mark.parametrize("harness", HARNESSES)
def test_install_cli_refuses_a_pin_that_is_not_a_plain_version(
    harness: str, tmp_path: Path
) -> None:
    result, calls, _, _ = _verb(harness, "install-cli", tmp_path, pin="latest")

    assert result.returncode != 0
    assert calls == []
    assert PINS[HARNESSES.index(harness)] in result.stderr


@needs_bash
@pytest.mark.parametrize("harness", HARNESSES)
def test_install_skills_copies_the_skills_and_writes_the_manifest_without_npm(
    harness: str, tmp_path: Path
) -> None:
    result, calls, home, _ = _verb(harness, "install-skills", tmp_path)

    assert result.returncode == 0, result.stderr
    assert calls == []
    dest = home / SKILLS_DIRS[harness]
    assert (dest / "demo-skill" / "SKILL.md").is_file()
    manifest = json.loads((dest.parent / "skills-manifest.json").read_text())
    assert manifest == {"skills": ["demo-skill"]}


@needs_bash
@pytest.mark.parametrize("harness", HARNESSES)
def test_install_is_still_both_halves(harness: str, tmp_path: Path) -> None:
    """`install` stays the whole build-time contract: the CLI, then the skills."""
    result, calls, home, _ = _verb(harness, "install", tmp_path)

    assert result.returncode == 0, result.stderr
    assert len(calls) == 1
    assert (home / SKILLS_DIRS[harness] / "demo-skill").is_dir()


@pytest.mark.parametrize("harness", HARNESSES)
@pytest.mark.parametrize("verb", ["install-cli", "install-skills"])
def test_the_build_verbs_do_not_check_the_gateway_environment(harness: str, verb: str) -> None:
    """They run during `docker build`, where those values do not exist."""
    lines = [
        line
        for line in (HARNESS_DIR / f"{harness}.sh").read_text().splitlines()
        if not line.strip().startswith("#")
    ]
    dispatch = next(line for line in lines if line.strip().startswith(f"{verb})"))

    assert "require_harness_env" not in dispatch, dispatch
