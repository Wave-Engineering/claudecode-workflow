"""#1565: the kahuna-bootstrap pushes `kahuna/<id>` in the one shape the pre-push gate exempts.

`pre-push-test-gate.sh` exempts a `kahuna/*` push only when it is ONE plain
`git [-C <path>] push [-u] <remote> <ref>` call. A bootstrap node that chained the branch cut,
the push and a pipe or an `echo p=$?` got the compound command refused, and the wave aborted.
These tests take the push line the bootstrap prompt actually prints and run it through the REAL
hook, with no test sentinel, so a prompt edit that drifts out of the exempt shape fails here.
"""

from __future__ import annotations

import json
import os
import re
import subprocess
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
GATE = ROOT / "scripts" / "hooks" / "workflow" / "pre-push-test-gate.sh"
WORKFLOW = ROOT / "skills" / "nextwave" / "per-wave-workflow.js"

KAHUNA = "kahuna/25-P2W1"
CLONE = "/work/target-clone"


def _bootstrap_prompt() -> str:
    src = WORKFLOW.read_text()
    start = src.index("const kahunaBootstrap = await agent(")
    return src[start : src.index("{ label: `kahuna-bootstrap:", start)]


def _printed_push_line() -> str:
    """The one line of the bootstrap prompt that is the kahuna push, with the template variables filled in."""
    lines = [ln.strip() for ln in _bootstrap_prompt().splitlines() if "push -u origin ${KAHUNA_BRANCH}" in ln]
    assert len(lines) == 1, f"the bootstrap prompt must print the kahuna push exactly once, found {len(lines)}"
    line = lines[0]
    # The prompt line is `    `     git -C ${TARGET_REPO_DIR} push -u origin ${KAHUNA_BRANCH}`,` in JS source.
    m = re.search(r"git -C \$\{TARGET_REPO_DIR\} push -u origin \$\{KAHUNA_BRANCH\}", line)
    assert m, f"unexpected shape of the printed push line: {line!r}"
    return m.group(0).replace("${TARGET_REPO_DIR}", CLONE).replace("${KAHUNA_BRANCH}", KAHUNA)


@pytest.fixture(scope="module")
def repo(tmp_path_factory: pytest.TempPathFactory) -> Path:
    r = tmp_path_factory.mktemp("clone")
    env = {**os.environ, "GIT_CONFIG_GLOBAL": "/dev/null"}
    subprocess.run(["git", "-C", str(r), "init", "-q"], check=True, env=env)
    subprocess.run(
        ["git", "-C", str(r), "-c", "user.name=t", "-c", "user.email=t@example.invalid", "commit", "-q", "--allow-empty", "-m", "init"],
        check=True,
        env=env,
    )
    subprocess.run(["git", "-C", str(r), "checkout", "-q", "-b", "fix/1-a"], check=True, env=env)
    return r


def _gate(command: str, cwd: Path, sid: str) -> str:
    """The hook's stdout for this Bash command, with no test sentinel for the session."""
    sentinel = Path(f"/tmp/claude-tests-ran-{sid}")
    sentinel.unlink(missing_ok=True)
    payload = json.dumps({"session_id": sid, "cwd": str(cwd), "tool_input": {"command": command}})
    env = {k: v for k, v in os.environ.items() if k not in ("WAVE_FLIGHT_ID", "PUSH_GATE_DISABLED", "PUSH_GATE_EXTRA_BRANCH_RE")}
    out = subprocess.run(["bash", str(GATE)], input=payload, capture_output=True, text=True, env=env)
    assert out.returncode == 0, out.stderr
    return out.stdout


def _blocked(stdout: str) -> bool:
    return '"decision":"block"' in stdout.replace(" ", "")


class TestBootstrapPushShape:
    def test_the_printed_push_is_allowed_with_no_test_sentinel(self, repo: Path) -> None:
        line = _printed_push_line()
        assert line == f"git -C {CLONE} push -u origin {KAHUNA}"
        assert not _blocked(_gate(line, repo, "t1565-plain")), "the exact line the prompt prints must be the exempt shape"

    @pytest.mark.parametrize(
        "command",
        [
            # the shapes from the report
            f"cd {CLONE} && git branch {KAHUNA} origin/main && git push -u origin {KAHUNA} | tail",
            f"git -C {CLONE} push -u origin {KAHUNA}; echo p=$?",
            f"git -C {CLONE} branch {KAHUNA} origin/main && git -C {CLONE} push -u origin {KAHUNA}",
            f"git -C {CLONE} push -u origin {KAHUNA} || echo rejected",
        ],
    )
    def test_the_compound_shapes_are_blocked(self, repo: Path, command: str) -> None:
        assert _blocked(_gate(command, repo, "t1565-compound")), f"{command!r} must not be exempt"

    def test_the_refusal_names_the_plain_push_form(self, repo: Path) -> None:
        out = _gate(f"cd {CLONE} && git push -u origin {KAHUNA}", repo, "t1565-reason")
        assert _blocked(out)
        reason = json.loads(out)["reason"]
        assert "kahuna/*" in reason and "campaign/*" in reason, "the refusal names the integration refs"
        assert "ONE plain" in reason and "own Bash call" in reason, "the refusal names the plain-push form"
        assert "ls-remote" in reason, "the refusal points the read-back at a separate call"
        assert "toolchain" in reason, "the refusal says the toolchain is not the remedy"


class TestBootstrapPromptContract:
    def test_the_prompt_demands_one_plain_push_and_a_separate_read_back(self) -> None:
        p = _bootstrap_prompt()
        assert "TWO separate Bash calls" in p, "the cut and the push are separate calls"
        assert "EXACTLY as printed" in p and "ONE plain command" in p, "the push is run as printed"
        assert '"cd", "&&", ";"' in p and '"$?"' in p, "the chaining shapes are named and forbidden"
        assert "never chained to the push" in p, "the ls-remote proof is its own call"

    def test_a_rejected_push_is_ready_false_and_never_a_config_suggestion(self) -> None:
        p = _bootstrap_prompt()
        assert "If the push is REJECTED, return ready:false with the rejection text in notes" in p
        assert "NEVER" in p and "suggest a change to the toolchain, the hooks, the push policy or any config" in p
        assert "the only" in p and "remedy you may name is running that one plain push again" in p
