"""Every git call of a package install answers a `RemoteFailure`, never a bare `GitError`
(issue 31)."""

from __future__ import annotations

import pytest

from orchestrator.application.git_failure import AUTH_HINT
from orchestrator.application.use_cases import packages
from orchestrator.domain.errors import RemoteFailure
from orchestrator.domain.ports.git import GitError
from tests.unit.application.package_fixtures import PATH, package_text
from tests.unit.application.package_world import URL, World
from tests.unit.fakes.git import FakeGit

REFUSED = GitError(
    command="git ls-remote",
    exit_code=128,
    output="fatal: Authentication failed for 'https://github.com/org/hub.git/'",
)


def git_failing_at(call: str) -> FakeGit:
    """A git whose commands answer, in the order an install runs them, until `call`."""
    if call == "ls_remote":
        return FakeGit(ls_remote=[REFUSED])
    if call == "clone_base":
        return FakeGit(clone_base=[REFUSED])
    if call == "fetch_base":
        return FakeGit(base_exists=[True], fetch_base=[REFUSED])
    if call == "read_package":
        return FakeGit(read_file=[REFUSED])
    return FakeGit(read_file=[package_text(), REFUSED])


@pytest.mark.parametrize(
    "call", ["ls_remote", "clone_base", "fetch_base", "read_package", "read_template"]
)
def test_a_git_failure_at_any_step_is_a_remote_failure_and_stores_nothing(call: str) -> None:
    world = World()
    world.git = git_failing_at(call)

    with pytest.raises(RemoteFailure) as caught:
        packages.install_package(
            world.ports, world.project.id, repository_id=world.hub.id, path=PATH, ref="main"
        )

    assert caught.value.url == URL
    assert caught.value.hint == AUTH_HINT
    assert caught.value.output == REFUSED.output
    assert caught.value.__cause__ is REFUSED
    assert world.stored() == []
    assert world.packages.get(world.project.id) is None
