"""The Docker-for-Runs daemon keeps its build cache under a stated limit (issue #148, 2027-01-01).

Measured on a production instance: 122.8 GB of build cache on `docker-data`, nothing
collecting it. dockerd 29's own default lets BuildKit's cache grow to 80 % of the disk
(moby `daemon/internal/builder-next/worker/gc.go`, `defaultMaxUsedPercentage`), which on a
host that also carries Postgres, the worktrees and the images is a full disk. The sidecar's
`daemon.json` sets `builder.gc.defaultMaxUsedSpace`, inline through a compose `configs`
entry, so the folder gains no file a compose-only platform would have to provide.
"""

from __future__ import annotations

import json
from typing import Any

import yaml

from tests.unit.conftest import REPO_ROOT

COMPOSE = REPO_ROOT / "deploy" / "docker-compose.yml"
GUIDE = REPO_ROOT / "guide" / "host" / "docker-for-runs.md"
LIMIT = "20GB"


def _compose() -> dict[str, Any]:
    loaded = yaml.safe_load(COMPOSE.read_text())
    assert isinstance(loaded, dict)
    return loaded


def _daemon_json() -> dict[str, Any]:
    compose = _compose()
    mounts = compose["services"]["docker"].get("configs", [])
    targets = [
        m for m in mounts if isinstance(m, dict) and m.get("target") == "/etc/docker/daemon.json"
    ]
    assert len(targets) == 1, mounts
    source = compose["configs"][targets[0]["source"]]
    assert set(source) == {"content"}, "inline content: the folder ships no extra file"
    loaded = json.loads(source["content"])
    assert isinstance(loaded, dict)
    return loaded


def test_the_sidecar_reads_a_daemon_json_with_builder_gc_on() -> None:
    gc = _daemon_json()["builder"]["gc"]

    assert gc["enabled"] is True


def test_the_build_cache_is_capped_at_the_stated_limit() -> None:
    gc = _daemon_json()["builder"]["gc"]

    assert gc["defaultMaxUsedSpace"] == LIMIT
    assert "policy" not in gc, "a policy list replaces the default rules the cap relies on"


def test_the_daemon_json_sets_nothing_the_command_line_sets() -> None:
    """dockerd refuses to start when a directive is both a flag and a config key."""
    config = _daemon_json()
    command = _compose()["services"]["docker"]["command"]

    assert command[0] == "dockerd"
    flags = {arg.split("=", 1)[0].removeprefix("--") for arg in command[1:]}
    assert not flags & set(config), flags & set(config)


def test_the_guide_states_the_limit_and_what_it_leaves_out() -> None:
    text = GUIDE.read_text()

    assert "20 GB" in text
    assert "docker image prune" in text
