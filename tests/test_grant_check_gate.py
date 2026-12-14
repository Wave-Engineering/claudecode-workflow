"""scripts/grant-check-gate.sh: the mechanical gate behind the Factory Grant Check exception (#1508).

The gate lifts /precheck's human STOP, so the property under test is that it FAILS CLOSED: exactly one
case answers `granted` (the declaration on the BASE branch, the exact declared command, exit 0, and
stdout that is exactly one line for this PR and this head) and every other case answers `not-granted`.

Driven for real against a throwaway git repo, with `oaw-factory` replaced by a fake that logs its argv
and stdin and prints what the test tells it to.
"""

from __future__ import annotations

import json
import os
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
GATE = REPO_ROOT / "scripts" / "grant-check-gate.sh"

SLUG = "acme/factory/alpha"
PR = "42"
AGENT = "dev-alpha-1"
CONFIG_OK = "# Project\n\n## Toolchain\n- **Validation:** `make test`\n- **Grant check:** `oaw-factory grant check`\n"

FAKE = r"""#!/usr/bin/env python3
import json, os, sys, time
stdin = sys.stdin.read()
with open(os.environ["FAKE_LOG"], "a") as f:
    f.write(json.dumps({"argv": sys.argv[1:], "stdin": stdin, "cwd": os.getcwd()}) + "\n")
time.sleep(float(os.environ.get("FAKE_SLEEP", "0")))
sys.stderr.write(os.environ.get("FAKE_ERR", ""))
sys.stdout.write(os.environ.get("FAKE_OUT", ""))
sys.exit(int(os.environ.get("FAKE_RC", "0")))
"""


def _git(repo: Path, *args: str) -> str:
    return subprocess.run(["git", "-C", str(repo), *args], check=True, capture_output=True, text=True).stdout.strip()


@pytest.fixture()
def world(tmp_path: Path):
    bin_dir = tmp_path / "bin"
    bin_dir.mkdir()
    fake = bin_dir / "oaw-factory"
    fake.write_text(FAKE)
    fake.chmod(0o755)
    # A `timeout` shim that records the bound the gate asked for, then runs the real one.
    real_timeout = subprocess.run(["bash", "-c", "command -v timeout"], check=True, capture_output=True, text=True).stdout.strip()
    shim = bin_dir / "timeout"
    shim.write_text(f'#!/usr/bin/env bash\nprintf "%s\\n" "$1" >> "{tmp_path}/timeouts.log"\nexec {real_timeout} "$@"\n')
    shim.chmod(0o755)
    repo = tmp_path / "repo"
    repo.mkdir()
    _git(repo, "init", "-q", "-b", "main")
    _git(repo, "config", "user.email", "t@example.invalid")
    _git(repo, "config", "user.name", "t")
    (repo / ".claude-project.md").write_text(CONFIG_OK)
    _git(repo, "add", ".")
    _git(repo, "commit", "-q", "-m", "base")
    _git(repo, "update-ref", "refs/remotes/origin/main", "HEAD")  # what origin/main is in a clone
    head = _git(repo, "rev-parse", "HEAD")
    env = {
        "PATH": f"{bin_dir}:{os.environ['PATH']}",
        "HOME": str(tmp_path),
        "FAKE_LOG": str(tmp_path / "calls.log"),
        "FAKE_OUT": f"granted pr={PR} head={head} grant=note-7f3a\n",
    }
    return repo, env, head, tmp_path


def _run(repo: Path, env: dict, head: str, *, pr: str = PR, slug: str = SLUG, base: str = "main", agent: str = AGENT, **extra: str):
    return subprocess.run(
        ["bash", str(GATE), "check", str(repo), slug, pr, head, base, agent],
        env={**env, **extra},
        input="caller-input-must-never-reach-the-check\n",
        capture_output=True,
        text=True,
        timeout=60,
    )


def _timeouts(tmp: Path) -> list[str]:
    log = tmp / "timeouts.log"
    return log.read_text().split() if log.exists() else []


def _calls(tmp: Path) -> list[dict]:
    log = tmp / "calls.log"
    return [json.loads(line) for line in log.read_text().splitlines()] if log.exists() else []


def _declare_on_base(repo: Path, text: str) -> None:
    """Replace .claude-project.md as origin/main has it (a merged change), and in the working tree."""
    (repo / ".claude-project.md").write_text(text)
    _git(repo, "add", ".")
    _git(repo, "commit", "-q", "-m", "config")
    _git(repo, "update-ref", "refs/remotes/origin/main", "HEAD")


# ── the one case that grants ────────────────────────────────────────────────────────────────────


def test_granted_prints_the_line_and_exits_0(world):
    repo, env, head, tmp = world
    r = _run(repo, env, head)
    assert (r.returncode, r.stdout.strip()) == (0, f"granted pr={PR} head={head} grant=note-7f3a"), r.stderr
    assert r.stderr == ""


def test_the_command_gets_exactly_the_fixed_arguments_no_dry_run_no_stdin(world):
    repo, env, head, tmp = world
    assert _run(repo, env, head).returncode == 0
    (call,) = _calls(tmp)
    assert call["argv"] == ["grant", "check", "--repo", SLUG, "--pr", PR, "--head", head, "--agent", AGENT]
    assert "--dry-run" not in call["argv"] and "--approve" not in call["argv"]
    assert call["stdin"] == "", "stdin is /dev/null: the check can never read the caller's input (_run feeds it a sentinel)"
    assert Path(call["cwd"]).resolve() == repo.resolve(), "run from the repository root, where the session's identity lives"


def test_declaration_may_carry_prose_after_the_code_span(world):
    repo, env, head, _ = world
    _declare_on_base(repo, "- **Grant check:** `oaw-factory grant check` (rule 4 reads the dispatch record)\n")
    assert _run(repo, env, head).returncode == 0


def test_prose_before_the_code_span_is_not_a_declaration(world):
    repo, env, head, tmp = world
    _declare_on_base(repo, "- **Grant check:** disabled, formerly `oaw-factory grant check`\n")
    r = _run(repo, env, head)
    assert (r.returncode, _calls(tmp)) == (1, [])
    assert "not exactly" in r.stdout


# ── the declaration ─────────────────────────────────────────────────────────────────────────────


def test_a_declaration_only_in_the_working_tree_does_not_count(world):
    repo, env, head, tmp = world
    _declare_on_base(repo, "# Project\n\n- **Validation:** `make test`\n")  # origin/main declares nothing
    (repo / ".claude-project.md").write_text(CONFIG_OK)  # the agent's own edit, never merged
    r = _run(repo, env, head)
    assert r.returncode == 1
    assert r.stdout.startswith("not-granted no Grant check is declared"), r.stdout
    assert _calls(tmp) == [], "the command is never run"


def test_no_project_file_on_the_base_is_not_granted(world):
    repo, env, head, tmp = world
    _git(repo, "rm", "-q", ".claude-project.md")
    _git(repo, "commit", "-q", "-m", "drop")
    _git(repo, "update-ref", "refs/remotes/origin/main", "HEAD")
    r = _run(repo, env, head)
    assert r.returncode == 1
    assert "cannot read .claude-project.md at origin/main" in r.stdout
    assert _calls(tmp) == []


def test_an_unknown_base_is_not_granted(world):
    repo, env, head, tmp = world
    r = _run(repo, env, head, base="release/9")
    assert r.returncode == 1
    assert "origin/release/9" in r.stdout
    assert _calls(tmp) == []


@pytest.mark.parametrize(
    "declared",
    [
        "true",
        "oaw-factory grant check --dry-run",
        "oaw-factory grant checks",
        "oaw-factory grant check; echo hi",
        "oaw-factory  grant check",
        "/usr/bin/oaw-factory grant check",
        "sh -c 'oaw-factory grant check'",
        "",
    ],
)
def test_a_declaration_other_than_the_exact_command_is_not_granted(world, declared):
    repo, env, head, tmp = world
    _declare_on_base(repo, f"- **Grant check:** `{declared}`\n")
    r = _run(repo, env, head)
    assert r.returncode == 1
    assert "not exactly `oaw-factory grant check`" in r.stdout or "no Grant check is declared" in r.stdout, r.stdout
    assert _calls(tmp) == [], "no other program is ever run"


def test_a_declaration_with_no_code_span_is_not_granted(world):
    repo, env, head, tmp = world
    _declare_on_base(repo, "- **Grant check:** oaw-factory grant check\n")
    assert _run(repo, env, head).returncode == 1
    assert _calls(tmp) == []


# ── the command ─────────────────────────────────────────────────────────────────────────────────


def test_a_missing_command_is_not_granted(world):
    repo, env, head, tmp = world
    (tmp / "bin" / "oaw-factory").unlink()
    r = _run(repo, {**env, "PATH": f"{tmp / 'bin'}:/usr/bin:/bin"}, head)
    assert r.returncode == 1
    assert "oaw-factory is not on PATH" in r.stdout


@pytest.mark.parametrize("rc", [1, 2, 3, 127])
def test_a_non_zero_exit_is_not_granted_even_with_a_granted_line(world, rc):
    repo, env, head, _ = world
    r = _run(repo, env, head, FAKE_RC=str(rc), FAKE_ERR="rule 3: record not found\n")
    assert r.returncode == 1
    assert f"exited {rc}" in r.stdout
    assert "rule 3: record not found" in r.stdout, "the tool's reason reaches the checklist"


def test_a_timeout_is_not_granted(world):
    repo, env, head, _ = world
    r = _run(repo, env, head, FAKE_SLEEP="5", GRANT_CHECK_TIMEOUT_SEC="1")
    assert r.returncode == 1
    assert "timed out after 1s" in r.stdout


@pytest.mark.parametrize("value", ["", "0", "abc", "-5", "601", "99999", "1.5"])
def test_a_bad_timeout_value_falls_back_to_the_default_and_never_removes_the_bound(world, value):
    repo, env, head, tmp = world
    r = _run(repo, env, head, GRANT_CHECK_TIMEOUT_SEC=value)
    assert r.returncode == 0, r.stdout
    assert _timeouts(tmp) == ["120"], "the bound actually applied is the default"


@pytest.mark.parametrize("value", ["1", "600"])
def test_a_valid_timeout_value_is_the_bound_applied(world, value):
    repo, env, head, tmp = world
    assert _run(repo, env, head, GRANT_CHECK_TIMEOUT_SEC=value).returncode == 0
    assert _timeouts(tmp) == [value]


# ── its answer ──────────────────────────────────────────────────────────────────────────────────


def _out(**kw: str) -> str:
    head = kw.get("head", "{head}")
    return f"granted pr={kw.get('pr', PR)} head={head} grant={kw.get('grant', 'note-7f3a')}\n"


@pytest.mark.parametrize(
    ("label", "build"),
    [
        ("another PR", lambda h: _out(pr="43", head=h)),
        ("another head", lambda h: _out(head="f" * 40)),
        ("a short head", lambda h: _out(head=h[:8])),
        ("an uppercase head", lambda h: _out(head=h.upper())),
        ("trailing text", lambda h: _out(head=h).rstrip("\n") + " (dry run)\n"),
        ("a second line", lambda h: _out(head=h) + "ok\n"),
        ("a leading line", lambda h: "checking...\n" + _out(head=h)),
        ("an empty answer", lambda h: ""),
        ("a blank answer", lambda h: "\n"),
        ("a different word", lambda h: _out(head=h).replace("granted", "GRANTED")),
        ("a refusal", lambda h: f"refused pr={PR} head={h}\n"),
        ("an id with a space", lambda h: _out(head=h, grant="note 7")),
        ("an empty id", lambda h: _out(head=h, grant="")),
        ("an id with shell characters", lambda h: _out(head=h, grant="$(id)")),
        ("no pr field", lambda h: f"granted head={h} grant=x\n"),
    ],
)
def test_an_exit_0_with_anything_but_exactly_the_granted_line_is_not_granted(world, label, build):
    repo, env, head, _ = world
    r = _run(repo, env, head, FAKE_OUT=build(head))
    assert r.returncode == 1, f"{label}: {r.stdout}"
    assert r.stdout.startswith("not-granted "), label


def test_the_mismatch_reasons_name_what_differed(world):
    repo, env, head, _ = world
    assert "for PR/MR 43, not 42" in _run(repo, env, head, FAKE_OUT=_out(pr="43", head=head)).stdout
    assert "for head ffffffff" in _run(repo, env, head, FAKE_OUT=_out(head="f" * 40)).stdout


# ── the arguments ───────────────────────────────────────────────────────────────────────────────


@pytest.mark.parametrize(
    "bad",
    [
        {"slug": "alpha"},
        {"slug": "acme/alpha beta"},
        {"slug": "acme/;id"},
        {"pr": "0"},
        {"pr": "-1"},
        {"pr": "4x"},
        {"pr": ""},
        {"base": "../main"},
        {"base": "-main"},
        {"base": "ma in"},
        {"base": ""},
        {"agent": ""},
        {"agent": "-dev"},
        {"agent": "dev alpha"},
        {"agent": "dev;id"},
        {"agent": "dev$(id)"},
        {"agent": "dev\n"},
        {"agent": "dev\nextra"},
    ],
)
def test_bad_arguments_exit_2_and_run_nothing(world, bad):
    repo, env, head, tmp = world
    r = _run(repo, env, head, **bad)
    assert r.returncode == 2, r.stdout
    assert _calls(tmp) == []


@pytest.mark.parametrize("head", ["", "abc", "A" * 40, "g" * 40, "a" * 39, "a" * 41])
def test_a_bad_head_exits_2_and_runs_nothing(world, head):
    repo, env, _, tmp = world
    assert _run(repo, env, head).returncode == 2
    assert _calls(tmp) == []


def test_wrong_argument_count_and_an_unknown_command_exit_2(world):
    repo, env, head, _ = world
    assert subprocess.run(["bash", str(GATE), "check", str(repo)], env=env, capture_output=True, text=True).returncode == 2
    assert subprocess.run(["bash", str(GATE), "grant", str(repo), SLUG, PR, head, "main", AGENT], env=env, capture_output=True, text=True).returncode == 2
    assert subprocess.run(["bash", str(GATE)], env=env, capture_output=True, text=True).returncode == 2
    assert subprocess.run(["bash", str(GATE), "check", str(repo / "nope"), SLUG, PR, head, "main", AGENT], env=env, capture_output=True, text=True).returncode == 2
    # the pre-#1511 six-argument form (no agent) is a usage error, never a silent grant
    assert subprocess.run(["bash", str(GATE), "check", str(repo), SLUG, PR, head, "main"], env=env, capture_output=True, text=True).returncode == 2
