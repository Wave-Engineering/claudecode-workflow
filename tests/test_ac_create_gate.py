"""scripts/hooks/workflow/ac-create-gate.sh: the AC rule, checked at creation (#1492).

The hook runs for real, calling the real scripts/precheck-ac-gate.sh lint.
"""

from __future__ import annotations

import json
import os
import shutil
import subprocess
from pathlib import Path

import pytest

REPO_ROOT = Path(__file__).resolve().parent.parent
HOOK = REPO_ROOT / "scripts" / "hooks" / "workflow" / "ac-create-gate.sh"
TEMPLATE = REPO_ROOT / "config" / "settings.template.json"

BAD = "## Acceptance Criteria\n\n- [ ] no regressions for one week\n"
GOOD = "## Acceptance Criteria\n\n- [ ] a test compares the installed copy with the source\n"
MARKED = "## Acceptance Criteria\n\n- [ ] no regressions for one week <!-- ac-gate: pre-merge -->\n"
MCP = "mcp__sdlc-server__"


def _run(payload: dict, cwd: Path | None = None, **env: str) -> dict | None:
    r = subprocess.run(
        ["bash", str(HOOK)],
        input=json.dumps({"cwd": str(cwd or REPO_ROOT), **payload}),
        env={**os.environ, **env},
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert r.returncode == 0, r.stderr
    return json.loads(r.stdout) if r.stdout.strip() else None


def _bash(command: str, cwd: Path | None = None, **env: str) -> dict | None:
    return _run({"tool_name": "Bash", "tool_input": {"command": command}}, cwd, **env)


def _blocked(out: dict | None) -> bool:
    return bool(out) and out.get("decision") == "block"


def _warned(out: dict | None) -> bool:
    return bool(out) and "decision" not in out and "ac-create-gate" in out["hookSpecificOutput"]["additionalContext"]


@pytest.mark.parametrize("tool", ["work_item", "pr_create"])
def test_mcp_create_blocks_a_post_close_line(tool: str) -> None:
    out = _run({"tool_name": MCP + tool, "tool_input": {"title": "t", "body": BAD}})
    assert _blocked(out)
    assert "P8" in out["reason"] and "no regressions for one week" in out["reason"]
    assert "ac-gate: pre-merge" in out["reason"]
    assert "ac-create-gate." not in out["reason"], "the temp path must not leak into the message"


@pytest.mark.parametrize("tool", ["work_item", "pr_create"])
def test_mcp_create_allows_a_checkable_line_and_the_override(tool: str) -> None:
    assert _run({"tool_name": MCP + tool, "tool_input": {"title": "t", "body": GOOD}}) is None
    assert _run({"tool_name": MCP + tool, "tool_input": {"title": "t", "body": MARKED}}) is None


def test_mcp_update_reads_body_and_section_under_its_heading() -> None:
    def update(patch: dict) -> dict | None:
        return _run({"tool_name": MCP + "work_item_update", "tool_input": {"issue_ref": "#1", "patch": patch}})

    assert _blocked(update({"body": BAD}))
    assert _blocked(update({"body_section": {"heading": "Acceptance Criteria", "content": "- [ ] verified in aws-test"}}))
    assert update({"body_section": {"heading": "Acceptance Criteria", "content": "- [ ] the render on the head matches"}}) is None
    assert update({"labels": ["x"]}) is None, "no body, nothing to read"
    # The same words under another heading are prose, and the lint does not read prose.
    assert update({"body_section": {"heading": "Notes", "content": "- verified in aws-test"}}) is None


def test_mcp_tools_that_write_no_body_are_ignored() -> None:
    assert _run({"tool_name": MCP + "pr_merge", "tool_input": {"number": 1}}) is None
    assert _run({"tool_name": "Read", "tool_input": {"file_path": "x"}}) is None


def test_cli_warns_and_does_not_block_by_default() -> None:
    inline = f'gh issue create --title x --body "{BAD}"'
    heredoc = f"gh issue create --title x --body \"$(cat <<'EOF'\n{BAD}EOF\n)\""
    for cmd in (inline, heredoc, f'glab issue create --description "{BAD}"', f'gh pr create --draft --body "{BAD}"'):
        out = _bash(cmd)
        assert _warned(out), cmd
        assert "AC_CREATE_GATE_BASH=block" in out["systemMessage"]


def test_cli_reads_a_body_file(tmp_path: Path) -> None:
    (tmp_path / "bad.md").write_text(BAD)
    (tmp_path / "good.md").write_text(GOOD)
    assert _warned(_bash("gh issue create --title x --body-file bad.md", cwd=tmp_path))
    assert _warned(_bash("gh issue create -F bad.md --title x", cwd=tmp_path))
    assert _warned(_bash(f"gh issue create --body-file={tmp_path}/bad.md", cwd=tmp_path))
    assert _bash("gh issue create --title x --body-file good.md", cwd=tmp_path) is None
    assert _bash("gh issue create --title x --body-file missing.md", cwd=tmp_path) is None
    assert _bash("gh issue create --title x --body-file -", cwd=tmp_path) is None


def test_cli_blocks_when_asked() -> None:
    assert _blocked(_bash(f'gh issue edit 5 --body "{BAD}"', AC_CREATE_GATE_BASH="block"))
    assert _bash(f'gh issue edit 5 --body "{GOOD}"', AC_CREATE_GATE_BASH="block") is None


@pytest.mark.parametrize(
    "cmd",
    [
        f'echo "{BAD}"',
        "gh issue list --search 'after merge'",
        "gh pr view 5",
        "gh pr merge 5 --squash",
        f'git commit -m "{BAD}"',
        "ls",
    ],
)
def test_cli_ignores_commands_that_do_not_create_or_edit(cmd: str) -> None:
    assert _bash(cmd, AC_CREATE_GATE_BASH="block") is None


def test_disable_switch() -> None:
    assert _run({"tool_name": MCP + "work_item", "tool_input": {"title": "t", "body": BAD}}, AC_CREATE_GATE_DISABLED="1") is None


def test_missing_lint_fails_open_with_a_warning(tmp_path: Path) -> None:
    """With no lint script anywhere, the call goes ahead and the agent is told it was not checked."""
    hooks = tmp_path / "scripts" / "hooks" / "workflow"
    hooks.mkdir(parents=True)
    shutil.copy(HOOK, hooks / HOOK.name)
    bare = tmp_path / "bin"
    bare.mkdir()
    for tool in ("jq", "bash", "dirname", "mktemp", "rm", "cat", "grep"):
        (bare / tool).symlink_to(shutil.which(tool))
    r = subprocess.run(
        ["bash", str(hooks / HOOK.name)],
        input=json.dumps({"tool_name": MCP + "work_item", "tool_input": {"title": "t", "body": BAD}}),
        env={"PATH": str(bare), "HOME": str(tmp_path)},
        capture_output=True,
        text=True,
        timeout=60,
    )
    assert r.returncode == 0, r.stderr
    out = json.loads(r.stdout)
    assert "decision" not in out and "NOT checked" in out["hookSpecificOutput"]["additionalContext"]


def test_registered_for_bash_and_for_the_three_mcp_tools() -> None:
    hooks = json.loads(TEMPLATE.read_text())["hooks"]["PreToolUse"]
    cmd = "~/.claude/scripts/hooks/workflow/ac-create-gate.sh"
    by_matcher = {g["matcher"]: [h["command"] for h in g["hooks"]] for g in hooks if any(h["command"] == cmd for h in g["hooks"])}
    assert "Bash" in by_matcher
    mcp = [m for m in by_matcher if m != "Bash"]
    assert len(mcp) == 1
    assert set(mcp[0].split("|")) == {MCP + "work_item", MCP + "work_item_update", MCP + "pr_create"}
    assert HOOK.stat().st_mode & 0o111
