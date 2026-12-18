"""Real-git proof for #1554: a relaunch must adopt a flight branch the server already has.

An earlier run pushed `chore/45-P2W1-flight`; the relaunch's clone has no local copy. The old
setup cut the worktree fresh from the kahuna, wrote another history, and the server refused
its push (non-fast-forward). These tests run the git commands the worktree-setup prompt gives
its agent (the prompt text is pinned in tests/regression/per_wave_loop.mjs) against real repos.
"""

from __future__ import annotations

import os
import subprocess
from pathlib import Path

import pytest

BRANCH = "chore/45-P2W1-flight"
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


def _commit(repo: Path, name: str, text: str) -> str:
    (repo / name).write_text(text, encoding="utf-8")
    git(repo, "add", name)
    git(repo, "commit", "-q", "-m", f"add {name}")
    return git(repo, "rev-parse", "HEAD").stdout.strip()


@pytest.fixture
def repos(tmp_path: Path) -> dict:
    """origin (bare) holding main, the kahuna, and a pushed flight branch; `target` is a clone WITHOUT the local flight branch."""
    origin = tmp_path / "origin.git"
    subprocess.run(["git", "init", "-q", "--bare", "-b", "main", str(origin)], check=True, env=_ENV)
    other = tmp_path / "other"
    subprocess.run(["git", "clone", "-q", str(origin), str(other)], check=True, env=_ENV, capture_output=True)
    _commit(other, "base.txt", "base\n")
    git(other, "push", "-q", "origin", "HEAD:main")
    git(other, "push", "-q", "origin", f"HEAD:refs/heads/{KAHUNA}")
    git(other, "switch", "-q", "-c", BRANCH)
    pushed = _commit(other, "flight.txt", "the earlier run's work\n")
    git(other, "push", "-q", "origin", f"HEAD:refs/heads/{BRANCH}")
    target = tmp_path / "target"
    subprocess.run(["git", "clone", "-q", str(origin), str(target)], check=True, env=_ENV, capture_output=True)
    git(target, "branch", "-D", BRANCH, check=False)  # a clone has no local flight branch
    return {"origin": origin, "target": target, "pushed": pushed, "wt": tmp_path / "wt-45"}


def _on_server(target: Path, branch: str) -> subprocess.CompletedProcess:
    return git(target, "ls-remote", "--exit-code", "--heads", "origin", f"refs/heads/{branch}", check=False)


def test_the_server_check_distinguishes_pushed_from_absent(repos: dict) -> None:
    target = repos["target"]
    git(target, "fetch", "--prune", "origin")
    pushed = _on_server(target, BRANCH)
    assert pushed.returncode == 0 and pushed.stdout.split()[0] == repos["pushed"]
    assert _on_server(target, "chore/99-P2W1-flight").returncode == 2, "an unpushed branch is absent: exit 2"


def test_a_fresh_cut_is_refused_and_the_adopted_worktree_pushes(repos: dict, tmp_path: Path) -> None:
    target, wt = repos["target"], repos["wt"]
    git(target, "fetch", "--prune", "origin")

    # the old behavior: a fresh cut from the kahuna writes another history; its push is refused
    fresh = tmp_path / "wt-fresh"
    git(target, "worktree", "add", "-q", str(fresh), "-b", BRANCH, f"origin/{KAHUNA}")
    _commit(fresh, "flight.txt", "a different implementation\n")
    refused = git(fresh, "push", "origin", f"HEAD:refs/heads/{BRANCH}", check=False)
    assert refused.returncode != 0 and "rejected" in refused.stderr, "the server refuses the non-fast-forward push"
    git(target, "worktree", "remove", "--force", str(fresh))
    git(target, "branch", "-D", BRANCH)

    # the new behavior: adopt the pushed branch
    git(target, "worktree", "add", "-q", str(wt), "-b", BRANCH, f"origin/{BRANCH}")
    assert git(wt, "rev-parse", "HEAD").stdout.strip() == repos["pushed"], "the worktree sits on the pushed sha"
    assert (wt / "flight.txt").read_text(encoding="utf-8") == "the earlier run's work\n", "the earlier work is there"
    new = _commit(wt, "more.txt", "this run's work on top\n")
    git(wt, "push", "origin", f"HEAD:refs/heads/{BRANCH}")
    assert _on_server(target, BRANCH).stdout.split()[0] == new, "the push fast-forwards the server"


def test_a_rework_adopts_then_merges_the_kahuna_without_rewriting(repos: dict) -> None:
    """#1521's step 2 still applies after the adoption: merge the kahuna in, never rebase or reset."""
    target, wt = repos["target"], repos["wt"]
    other = repos["origin"].parent / "other"
    git(other, "switch", "-q", "-c", "kahuna-advance", f"origin/{KAHUNA}")
    advance = _commit(other, "kahuna-only.txt", "landed on the kahuna meanwhile\n")
    git(other, "push", "-q", "origin", f"HEAD:refs/heads/{KAHUNA}")
    git(target, "fetch", "--prune", "origin")
    git(target, "worktree", "add", "-q", str(wt), "-b", BRANCH, f"origin/{BRANCH}")
    git(wt, "merge", "--no-edit", f"origin/{KAHUNA}")
    assert git(wt, "merge-base", "--is-ancestor", repos["pushed"], "HEAD", check=False).returncode == 0, "the pushed work is still an ancestor"
    assert git(wt, "merge-base", "--is-ancestor", advance, "HEAD", check=False).returncode == 0, "and the kahuna's tip is in"
