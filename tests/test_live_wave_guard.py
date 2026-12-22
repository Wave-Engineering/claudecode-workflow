"""Real-shell proof for #1558: the live-wave lock commands the prompts give their agents.

Two waves must never run in one clone at once, because the worktree setup's sweep deletes every other
wave's worktrees. The setup node (STEP 0A) reads a lock file; the terminal node releases it. The agents run
the shell lines the prompts print, so these tests take those lines FROM the prompts (rendered by node) and run
them against a real directory, with the lock in each state: absent, own, another wave's fresh, another wave's
stale. What the agent then DECIDES from them is prompt prose, pinned in tests/regression/per_wave_loop.mjs.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
from pathlib import Path

import pytest

REPO = Path(__file__).resolve().parent.parent
TTL = 360


def _render(expr: str) -> str:
    """Render a prompt with the engine's own modules: `expr` is a JS expression over the resume.js and wave-status.js exports."""
    script = (
        "import * as R from './skills/nextwave/resume.js'; import * as W from './skills/nextwave/wave-status.js';"
        f"process.stdout.write(String({expr}))"
    )
    out = subprocess.run(["node", "--input-type=module", "-e", script], cwd=REPO, capture_output=True, text=True)
    assert out.returncode == 0, out.stderr
    return out.stdout


def _setup_prompt(clone: Path, wave: str) -> str:
    args = json.dumps({"waveId": wave, "targetRepo": "o/r", "targetRepoDir": str(clone), "kahunaBranch": f"kahuna/1-{wave}", "group": [7, 8]})
    return _render(f"R.setupWorktreesPrompt({args})")


def _terminal_prompt(clone: Path, wave: str) -> str:
    args = json.dumps(
        {
            "waveId": wave, "targetRepo": "o/r", "targetRepoDir": str(clone), "kahunaBranch": f"kahuna/1-{wave}",
            "integrationBase": "main", "disposition": "held", "detail": "x", "blob": {"a": 1}, "path": str(clone / "blob.json"),
            "trajectoryEntry": {"wave": wave},
        }
    )
    return _render(f"W.persistTerminalPrompt({args})")


def _lines(prompt: str, start: str, stop: str) -> list[str]:
    """The indented shell lines of a prompt section that begins at `start` and ends before `stop`."""
    a = prompt.index(start)
    b = prompt.index(stop, a)
    return [ln.strip() for ln in prompt[a:b].splitlines() if re.match(r"^\s{4}(mkdir |owner=|find |\( set -C)", ln)]


def _sh(cmd: str) -> subprocess.CompletedProcess:
    return subprocess.run(["bash", "-c", cmd], capture_output=True, text=True)


@pytest.fixture
def clone(tmp_path: Path) -> Path:
    return tmp_path / "clone"


def _lock(clone: Path) -> Path:
    return clone / ".claude" / ".worktrees" / ".live-wave"


def _probe(clone: Path, wave: str) -> tuple[str, str]:
    """Run STEP 0A's three commands as the agent would. Returns (owner, find output)."""
    cmds = _lines(_setup_prompt(clone, wave), "STEP 0A", "STEP 0 —")
    mkdir, owner, find = [c.split("   #")[0] for c in cmds[:3]]
    assert mkdir.startswith("mkdir -p ") and owner.startswith("owner=$(head -n 1 ") and find.startswith("find ")
    out = _sh(f"{mkdir}\n{owner}\nprintf '%s' \"$owner\"; echo '|'; {find}")
    assert out.returncode in (0, 1), out.stderr  # find exits 1 on a missing lock, with its error silenced: that is the "no lock" answer
    own, _, found = out.stdout.partition("|\n")
    return own, found.strip()


def _age(path: Path, minutes: int) -> None:
    t = path.stat().st_mtime - minutes * 60
    os.utime(path, (t, t))


def test_the_prompt_commands_name_the_lock_and_the_window(clone):
    cmds = _lines(_setup_prompt(clone, "P1W1"), "STEP 0A", "STEP 0 —")
    assert str(_lock(clone)) in cmds[1] and str(_lock(clone)) in cmds[2], cmds
    assert f"-mmin -{TTL}" in cmds[2]


def test_no_lock_means_no_owner_and_no_find_output(clone):
    assert _probe(clone, "P1W1") == ("", "")  # the agent then takes the lock
    assert _lock(clone).parent.is_dir(), "the mkdir ran"


def test_a_fresh_lock_of_another_wave_is_seen_as_live(clone):
    _lock(clone).parent.mkdir(parents=True)
    _lock(clone).write_text("P1W1\n")
    owner, found = _probe(clone, "P2W1")
    assert owner == "P1W1" and found == str(_lock(clone))  # owner is not this wave AND the find printed the path: refuse


def test_the_lock_of_this_wave_is_seen_as_this_wave(clone):
    _lock(clone).parent.mkdir(parents=True)
    _lock(clone).write_text("P1W1\n")
    owner, found = _probe(clone, "P1W1")
    assert owner == "P1W1" and found == str(_lock(clone))  # same id: a relaunch of its own wave goes on


def test_a_lock_older_than_the_window_is_a_dead_holder(clone):
    _lock(clone).parent.mkdir(parents=True)
    _lock(clone).write_text("P1W1\n")
    _age(_lock(clone), TTL + 5)
    owner, found = _probe(clone, "P2W1")
    assert owner == "P1W1" and found == "", "the find prints nothing, so the agent treats the holder as dead"
    _age(_lock(clone), -(TTL + 5) + 30)  # 30 minutes old: fresh again
    assert _probe(clone, "P2W1")[1] == str(_lock(clone))


def _take(clone: Path, wave: str) -> str:
    """Run the prompt's ONE take-the-lock command as the agent would, and return its last output line."""
    cmds = _lines(_setup_prompt(clone, wave), "STEP 0A", "STEP 0 —")
    take = [c for c in cmds if c.startswith("( set -C;")]
    assert len(take) == 1, cmds
    out = _sh(f"mkdir -p {_lock(clone).parent}\n{take[0]}")
    return out.stdout.strip().splitlines()[-1]


def test_taking_a_free_lock_writes_the_wave_id(clone):
    assert _take(clone, "P2W1") == "held"
    assert _lock(clone).read_text() == "P2W1\n"
    assert _probe(clone, "P3W1")[1] == str(_lock(clone)), "a lock just written is fresh"


def test_taking_a_dead_holders_lock_after_removing_it(clone):
    _lock(clone).parent.mkdir(parents=True)
    _lock(clone).write_text("P1W1\n")
    _age(_lock(clone), TTL + 5)
    _lock(clone).unlink()  # the prompt tells the agent to rm -f a lock whose owner is not this wave
    assert _take(clone, "P2W1") == "held"
    assert _lock(clone).read_text() == "P2W1\n"


def test_taking_the_lock_of_this_wave_refreshes_its_heartbeat(clone):
    _lock(clone).parent.mkdir(parents=True)
    _lock(clone).write_text("P2W1\n")
    _age(_lock(clone), TTL + 5)
    assert _probe(clone, "P2W1")[1] == "", "stale before"
    assert _take(clone, "P2W1") == "held"
    assert _lock(clone).read_text() == "P2W1\n"
    assert _probe(clone, "P2W1")[1] == str(_lock(clone)), "the touch made it fresh"


def test_a_wave_that_loses_the_race_is_told_so_and_changes_nothing(clone):
    """Two waves start together: both probed an empty clone, one created the lock first. The other must see LOST."""
    _lock(clone).parent.mkdir(parents=True)
    _lock(clone).write_text("P1W1\n")  # P1W1 won the race
    before = _lock(clone).stat().st_mtime
    assert _take(clone, "P2W1") == "LOST"
    assert _lock(clone).read_text() == "P1W1\n", "noclobber: the winner's lock is untouched"
    assert _lock(clone).stat().st_mtime == before


def _release_cmd(clone: Path, wave: str) -> str:
    line = [ln.strip() for ln in _terminal_prompt(clone, wave).splitlines() if ln.strip().startswith('[ "$(head -n 1')]
    assert len(line) == 1, line
    return line[0]


def test_the_terminal_node_releases_only_its_own_lock(clone):
    _lock(clone).parent.mkdir(parents=True)
    _lock(clone).write_text("P1W1\n")
    assert _sh(_release_cmd(clone, "P2W1")).returncode != 0 or _lock(clone).exists()
    assert _lock(clone).read_text() == "P1W1\n", "another wave's lock is left alone (a refused wave must not free the live wave's clone)"
    _sh(_release_cmd(clone, "P1W1"))
    assert not _lock(clone).exists(), "its own lock is removed"


def test_releasing_with_no_lock_is_harmless(clone):
    clone.mkdir()
    _sh(_release_cmd(clone, "P1W1"))
    assert not _lock(clone).exists()
