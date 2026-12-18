"""Real-git proof for #1552: the kahuna-bootstrap must not trust a stale tracking ref.

A wave's kahuna branch is deleted on the server when the wave promotes. A clone that
fetched it earlier keeps `refs/remotes/origin/<kahuna>` unless the fetch prunes, so a
relaunch of the same wave read that stale ref as "the branch exists" and never recut it.
These tests run the exact git commands the bootstrap prompt gives its agent (the prompt
text is pinned in test_per_wave_workflow_contract.py) against real repositories.
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import pytest

KAHUNA = "kahuna/25-P2W1"
_ENV = {
    "GIT_AUTHOR_NAME": "t",
    "GIT_AUTHOR_EMAIL": "t@example.com",
    "GIT_COMMITTER_NAME": "t",
    "GIT_COMMITTER_EMAIL": "t@example.com",
    "GIT_CONFIG_GLOBAL": "/dev/null",
    "GIT_CONFIG_SYSTEM": "/dev/null",
    "PATH": os.environ.get("PATH", "/usr/bin:/bin"),
}


def git(cwd: Path, *args: str, check: bool = True) -> subprocess.CompletedProcess:
    out = subprocess.run(["git", "-C", str(cwd), *args], capture_output=True, text=True, env=_ENV)
    if check and out.returncode != 0:
        raise AssertionError(f"git {' '.join(args)} failed ({out.returncode}): {out.stderr}")
    return out


@pytest.fixture
def repos(tmp_path: Path) -> dict[str, Path]:
    """origin (bare), `target` (the engine's clone), `other` (a second clone that pushes and deletes)."""
    origin = tmp_path / "origin.git"
    subprocess.run(["git", "init", "-q", "--bare", "-b", "main", str(origin)], check=True, env=_ENV)
    other = tmp_path / "other"
    subprocess.run(["git", "clone", "-q", str(origin), str(other)], check=True, env=_ENV, capture_output=True)
    (other / "a.txt").write_text("a\n", encoding="utf-8")
    git(other, "add", "a.txt")
    git(other, "commit", "-q", "-m", "base")
    git(other, "push", "-q", "origin", "HEAD:main")
    target = tmp_path / "target"
    subprocess.run(["git", "clone", "-q", str(origin), str(target)], check=True, env=_ENV, capture_output=True)
    return {"origin": origin, "other": other, "target": target}


def _publish_kahuna(r: dict[str, Path]) -> str:
    git(r["other"], "push", "-q", "origin", f"HEAD:refs/heads/{KAHUNA}")
    return git(r["other"], "rev-parse", "HEAD").stdout.strip()


def _delete_kahuna_on_server(r: dict[str, Path]) -> None:
    git(r["other"], "push", "-q", "origin", "--delete", KAHUNA)


def _server_has(target: Path) -> subprocess.CompletedProcess:
    return git(target, "ls-remote", "--exit-code", "--heads", "origin", f"refs/heads/{KAHUNA}", check=False)


def test_bare_fetch_keeps_the_stale_ref_and_prune_clears_it(repos: dict[str, Path]) -> None:
    sha = _publish_kahuna(repos)
    target = repos["target"]
    git(target, "fetch", "origin")  # the first run of the wave
    assert git(target, "rev-parse", f"refs/remotes/origin/{KAHUNA}").stdout.strip() == sha
    _delete_kahuna_on_server(repos)  # the wave promoted

    git(target, "fetch", "origin")  # the old step 1
    stale = git(target, "rev-parse", f"refs/remotes/origin/{KAHUNA}", check=False)
    assert stale.returncode == 0 and stale.stdout.strip() == sha, "a bare fetch keeps the stale tracking ref (the defect)"

    git(target, "fetch", "--prune", "origin")  # the new step 1
    assert git(target, "rev-parse", f"refs/remotes/origin/{KAHUNA}", check=False).returncode != 0, "prune removes it"


def test_ls_remote_asks_the_server_whatever_the_tracking_ref_says(repos: dict[str, Path]) -> None:
    target = repos["target"]
    absent = _server_has(target)
    assert absent.returncode == 2, f"the server has no such branch: exit 2, got {absent.returncode}"

    sha = _publish_kahuna(repos)
    git(target, "fetch", "--prune", "origin")
    present = _server_has(target)
    assert present.returncode == 0 and present.stdout.split()[0] == sha, "exists on the server: exit 0 and its sha"

    git(target, "fetch", "origin")
    _delete_kahuna_on_server(repos)
    assert git(target, "rev-parse", f"refs/remotes/origin/{KAHUNA}", check=False).returncode == 0, "stale ref still resolves"
    assert _server_has(target).returncode == 2, "but the server read says it is gone: the bootstrap recuts"


def test_unreadable_server_is_neither_present_nor_absent(repos: dict[str, Path], tmp_path: Path) -> None:
    target = repos["target"]
    git(target, "remote", "set-url", "origin", str(tmp_path / "no-such-remote.git"))
    out = _server_has(target)
    assert out.returncode not in (0, 2), f"an unreadable server must not read as absent (exit {out.returncode})"


def test_git_renames_a_checked_out_branch_silently_so_the_prompt_checks_worktrees(repos: dict[str, Path]) -> None:
    """Why step 3 reads `worktree list --porcelain` first: `branch -m` does not refuse a checked-out branch."""
    target = repos["target"]
    git(target, "switch", "-q", "-c", KAHUNA)
    assert f"branch refs/heads/{KAHUNA}" in git(target, "worktree", "list", "--porcelain").stdout, "the guard's line is there"
    renamed = git(target, "branch", "-m", KAHUNA, f"stale/{KAHUNA}-abc1234", check=False)
    assert renamed.returncode == 0, "git itself would not have stopped the rename"
    assert git(target, "rev-parse", "--verify", "-q", f"refs/heads/{KAHUNA}", check=False).returncode != 0


def test_a_stale_local_branch_is_moved_aside_never_deleted(repos: dict[str, Path]) -> None:
    old = _publish_kahuna(repos)
    target = repos["target"]
    git(target, "fetch", "origin")
    git(target, "branch", KAHUNA, f"origin/{KAHUNA}")  # left from the earlier run
    _delete_kahuna_on_server(repos)
    git(target, "fetch", "--prune", "origin")
    assert _server_has(target).returncode == 2

    blocked = git(target, "branch", KAHUNA, "origin/main", check=False)
    assert blocked.returncode != 0, "the cut fails on a leftover local branch"
    # the bootstrap's step 3: rename it aside, keeping its commits reachable
    s = git(target, "rev-parse", "--short=7", f"refs/heads/{KAHUNA}").stdout.strip()
    git(target, "branch", "-m", KAHUNA, f"stale/{KAHUNA}-{s}")
    assert git(target, "rev-parse", f"refs/heads/stale/{KAHUNA}-{s}").stdout.strip() == old, "the old tip is still there"
    git(target, "branch", KAHUNA, "origin/main")
    git(target, "push", "-q", "-u", "origin", KAHUNA)
    server = _server_has(target)
    tracking = git(target, "rev-parse", f"refs/remotes/origin/{KAHUNA}").stdout.strip()
    assert server.returncode == 0 and server.stdout.split()[0] == tracking, "the verify: server sha agrees with the tracking ref"
