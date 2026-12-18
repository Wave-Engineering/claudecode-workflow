"""tests/test_wave_plan_check.py: black-box tests for scripts/wave-plan-check (#1494).

Every test runs the script as a subprocess, the way a dev agent runs it on its
plan before launching the wave engine.  Each rule gets a fixture that breaks
only that rule.
"""

from __future__ import annotations

import copy
import json
import os
import subprocess
import sys
from pathlib import Path

import pytest

SCRIPT = Path(__file__).resolve().parent.parent / "scripts" / "wave-plan-check"

PROVIDER = "acme/provider"
CONSUMER = "acme/consumer"

WORKSPACE_ROWS = [
    {"slug": PROVIDER, "clone_path": "/work/provider", "forge": "github", "protected_branch": "main"},
    {"slug": CONSUMER, "clone_path": "/work/consumer", "forge": "github", "protected_branch": "trunk"},
]

VALID_PLAN: dict = {
    "plan_id": "feat-7",
    "project": PROVIDER,
    "repo": PROVIDER,
    "phases": [
        {
            "name": "Provider then consumer",
            "waves": [
                {
                    "id": "wave-1",
                    "issues": [
                        {"number": 11, "title": "provider api", "deps": []},
                        {"number": 12, "title": "provider docs", "deps": []},
                    ],
                },
                {
                    "id": "wave-2",
                    "issues": [
                        {"number": 21, "title": "consumer", "repo": CONSUMER, "deps": [f"{PROVIDER}#11"]},
                    ],
                },
            ],
        }
    ],
}


def _md_table(rows: list[dict]) -> str:
    out = ["Some prose before the table.", "", "| slug | clone path | forge | protected branch |", "|---|---|---|---|"]
    for row in rows:
        out.append(f"| `{row['slug']}` | `{row['clone_path']}` | {row['forge']} | `{row['protected_branch']}` |")
    out += ["", "Prose after."]
    return "\n".join(out) + "\n"


def run(tmp_path: Path, plan, rows=None, *, md: bool = True, extra=()) -> subprocess.CompletedProcess:
    rows = WORKSPACE_ROWS if rows is None else rows
    plan_path = tmp_path / "plan.json"
    plan_path.write_text(json.dumps(plan), encoding="utf-8")
    ws_path = tmp_path / ("workspace.md" if md else "workspace.json")
    ws_path.write_text(_md_table(rows) if md else json.dumps(rows), encoding="utf-8")
    return subprocess.run(
        [sys.executable, str(SCRIPT), str(plan_path), "--workspace", str(ws_path), *extra],
        capture_output=True,
        text=True,
    )


def _plan() -> dict:
    return copy.deepcopy(VALID_PLAN)


def test_script_is_executable_and_help_documents_flags() -> None:
    assert os.access(SCRIPT, os.X_OK)
    out = subprocess.run([sys.executable, str(SCRIPT), "--help"], capture_output=True, text=True)
    assert out.returncode == 0
    for flag in ("--workspace", "--verify-clones", "--launch-args"):
        assert flag in out.stdout
    assert "Exit codes" in out.stdout


def test_valid_two_repo_plan_passes(tmp_path: Path) -> None:
    out = run(tmp_path, _plan())
    assert out.returncode == 0, out.stdout + out.stderr
    assert out.stdout.startswith("PASS 2 waves, 2 repos")


def test_rule_unqualified(tmp_path: Path) -> None:
    plan = _plan()
    del plan["repo"]
    out = run(tmp_path, plan)
    assert out.returncode == 1
    assert "FAIL unqualified: wave wave-1 issue 11" in out.stdout


def test_rule_no_project_missing(tmp_path: Path) -> None:
    plan = _plan()
    del plan["project"]
    out = run(tmp_path, plan)
    assert out.returncode == 1
    assert "FAIL no-project" in out.stdout
    # it is the only finding: nothing else about this plan is wrong
    assert out.stdout.count("FAIL") == 1


@pytest.mark.parametrize("bad", ["", "   ", 5, None, ["acme/provider"]])
def test_rule_no_project_bad_value(tmp_path: Path, bad) -> None:
    plan = _plan()
    plan["project"] = bad
    out = run(tmp_path, plan)
    assert out.returncode == 1
    assert "FAIL no-project" in out.stdout


def test_rule_straddle(tmp_path: Path) -> None:
    plan = _plan()
    plan["phases"][0]["waves"][0]["issues"].append({"number": 13, "title": "x", "repo": CONSUMER, "deps": []})
    out = run(tmp_path, plan)
    assert out.returncode == 1
    assert "FAIL straddle: wave wave-1" in out.stdout


def test_rule_dep_unresolved(tmp_path: Path) -> None:
    plan = _plan()
    plan["phases"][0]["waves"][1]["issues"][0]["deps"] = [f"{PROVIDER}#99"]
    out = run(tmp_path, plan)
    assert out.returncode == 1
    assert "FAIL dep-unresolved: acme/consumer#21 (wave wave-2)" in out.stdout


def test_bare_dep_resolves_within_own_repo_only(tmp_path: Path) -> None:
    plan = _plan()
    # bare 11 means consumer#11, which does not exist: it must not resolve to provider#11
    plan["phases"][0]["waves"][1]["issues"][0]["deps"] = [11]
    out = run(tmp_path, plan)
    assert out.returncode == 1
    assert "FAIL dep-unresolved" in out.stdout


def test_rule_dep_order(tmp_path: Path) -> None:
    plan = _plan()
    waves = plan["phases"][0]["waves"]
    waves[0], waves[1] = waves[1], waves[0]
    out = run(tmp_path, plan)
    assert out.returncode == 1
    assert "FAIL dep-order: acme/consumer#21 (wave wave-2)" in out.stdout
    assert "which is not an earlier wave" in out.stdout


def test_dep_in_same_wave_is_dep_order(tmp_path: Path) -> None:
    plan = _plan()
    plan["phases"][0]["waves"][0]["issues"][1]["deps"] = [11]
    out = run(tmp_path, plan)
    assert out.returncode == 1
    assert "FAIL dep-order: acme/provider#12 (wave wave-1)" in out.stdout


def test_rule_no_clone(tmp_path: Path) -> None:
    out = run(tmp_path, _plan(), rows=WORKSPACE_ROWS[:1])
    assert out.returncode == 1
    assert f"FAIL no-clone: repo {CONSUMER}" in out.stdout


def test_workspace_extra_is_only_a_warning(tmp_path: Path) -> None:
    rows = WORKSPACE_ROWS + [
        {"slug": "acme/unused", "clone_path": "/work/unused", "forge": "github", "protected_branch": "main"}
    ]
    out = run(tmp_path, _plan(), rows=rows)
    assert out.returncode == 0
    assert "WARN workspace-extra: WORKSPACE row acme/unused" in out.stdout


PLAN_REPO = "acme/incr/parent"
PLAN_ROW = {"slug": PLAN_REPO, "clone_path": "/work/parent", "forge": "github", "protected_branch": "main"}


def test_plan_repo_that_owns_no_wave_passes_and_is_not_extra(tmp_path: Path) -> None:
    rows = WORKSPACE_ROWS + [PLAN_ROW]
    out = run(tmp_path, _plan(), rows=rows, extra=("--plan-repo", PLAN_REPO))
    assert out.returncode == 0, out.stdout + out.stderr
    assert "workspace-extra" not in out.stdout
    # without the flag the same input is still a pass, with the warning
    bare = run(tmp_path, _plan(), rows=rows)
    assert bare.returncode == 0
    assert f"WARN workspace-extra: WORKSPACE row {PLAN_REPO}" in bare.stdout


def test_plan_repo_with_no_row_fails(tmp_path: Path) -> None:
    out = run(tmp_path, _plan(), extra=("--plan-repo", PLAN_REPO))
    assert out.returncode == 1
    assert f"FAIL plan-repo: --plan-repo {PLAN_REPO} has no WORKSPACE row" in out.stdout


def test_plan_repo_on_another_forge_fails(tmp_path: Path) -> None:
    rows = WORKSPACE_ROWS + [{**PLAN_ROW, "forge": "gitlab"}]
    out = run(tmp_path, _plan(), rows=rows, extra=("--plan-repo", PLAN_REPO))
    assert out.returncode == 1
    assert "FAIL forge-mixed" in out.stdout


def test_plan_repo_relative_clone_path_fails(tmp_path: Path) -> None:
    rows = WORKSPACE_ROWS + [{**PLAN_ROW, "clone_path": "parent"}]
    out = run(tmp_path, _plan(), rows=rows, extra=("--plan-repo", PLAN_REPO))
    assert out.returncode == 1
    assert f"FAIL clone-path: {PLAN_REPO}" in out.stdout


def test_plan_repo_verify_clones_origin(tmp_path: Path) -> None:
    prov = tmp_path / "provider"
    cons = tmp_path / "consumer"
    parent = tmp_path / "parent"
    _git_clone_with_origin(prov, f"git@github.com:{PROVIDER}.git")
    _git_clone_with_origin(cons, f"https://github.com/{CONSUMER}.git")
    _git_clone_with_origin(parent, f"git@github.com:{PLAN_REPO}.git")
    rows = copy.deepcopy(WORKSPACE_ROWS) + [dict(PLAN_ROW)]
    rows[0]["clone_path"], rows[1]["clone_path"], rows[2]["clone_path"] = str(prov), str(cons), str(parent)
    flags = ("--verify-clones", "--plan-repo", PLAN_REPO)
    assert run(tmp_path, _plan(), rows=rows, extra=flags).returncode == 0

    subprocess.run(["git", "-C", str(parent), "remote", "set-url", "origin", "git@github.com:acme/other.git"], check=True)
    bad = run(tmp_path, _plan(), rows=rows, extra=flags)
    assert bad.returncode == 1
    assert "FAIL clone-origin" in bad.stdout and "acme/other" in bad.stdout


def test_rule_forge_mixed(tmp_path: Path) -> None:
    rows = copy.deepcopy(WORKSPACE_ROWS)
    rows[1]["forge"] = "gitlab"
    out = run(tmp_path, _plan(), rows=rows)
    assert out.returncode == 1
    assert "FAIL forge-mixed" in out.stdout


def test_rule_clone_path_relative(tmp_path: Path) -> None:
    rows = copy.deepcopy(WORKSPACE_ROWS)
    rows[0]["clone_path"] = "provider"
    out = run(tmp_path, _plan(), rows=rows)
    assert out.returncode == 1
    assert "FAIL clone-path: acme/provider" in out.stdout


def test_rule_cross_repo_flag(tmp_path: Path) -> None:
    plan = _plan()
    plan["phases"][0]["target_repos"] = ["acme/somewhere-else"]
    out = run(tmp_path, plan)
    assert out.returncode == 1
    # one finding per phase, not one per wave (the phase here has two waves)
    assert out.stdout.count("FAIL cross-repo-flag") == 1


def test_rule_duplicate_issue(tmp_path: Path) -> None:
    plan = _plan()
    plan["phases"][0]["waves"][1]["issues"].append({"number": 11, "title": "again", "repo": PROVIDER, "deps": []})
    out = run(tmp_path, plan)
    assert out.returncode == 1
    assert f"FAIL duplicate: {PROVIDER}#11 is in wave wave-1 and again in wave wave-2" in out.stdout


def test_rule_duplicate_wave_id(tmp_path: Path) -> None:
    plan = _plan()
    plan["phases"][0]["waves"][1]["id"] = "wave-1"
    out = run(tmp_path, plan)
    assert out.returncode == 1
    assert "FAIL duplicate: wave id wave-1" in out.stdout


def test_same_number_in_two_repos_is_not_a_duplicate(tmp_path: Path) -> None:
    plan = _plan()
    plan["phases"][0]["waves"][1]["issues"].append({"number": 11, "title": "other 11", "repo": CONSUMER, "deps": []})
    assert run(tmp_path, plan).returncode == 0


@pytest.mark.parametrize("declared", [[CONSUMER], [CONSUMER, PROVIDER]])
def test_cross_repo_flag_accepts_either_convention(tmp_path: Path, declared: list[str]) -> None:
    plan = _plan()
    plan["phases"][0]["cross_repo"] = True
    plan["phases"][0]["target_repos"] = declared
    assert run(tmp_path, plan).returncode == 0


@pytest.mark.parametrize("md", [True, False])
def test_workspace_forms_give_identical_results(tmp_path: Path, md: bool) -> None:
    out = run(tmp_path, _plan(), md=md, extra=("--launch-args",))
    assert out.returncode == 0, out.stdout + out.stderr
    objs = [json.loads(line) for line in out.stdout.splitlines() if line.startswith("{")]
    assert [o["waveId"] for o in objs] == ["wave-1", "wave-2"]
    assert objs[1]["targetRepoDir"] == "/work/consumer"
    assert objs[1]["protectedBranch"] == "trunk"


def test_launch_args_shape(tmp_path: Path) -> None:
    out = run(tmp_path, _plan(), extra=("--launch-args",))
    objs = [json.loads(line) for line in out.stdout.splitlines() if line.startswith("{")]
    assert objs[0] == {
        "waveId": "wave-1",
        "planId": "feat-7",
        "issues": [11, 12],
        "targetRepo": PROVIDER,
        "targetRepoDir": "/work/provider",
        "protectedBranch": "main",
        "kahunaBranch": "kahuna/feat-7-wave-1",
        "mode": "interactive",
    }
    assert objs[1]["targetRepo"] == CONSUMER
    assert objs[1]["issues"] == [21]


def test_launch_args_with_plan_repo_adds_plan_repo_dir(tmp_path: Path) -> None:
    rows = WORKSPACE_ROWS + [PLAN_ROW]
    out = run(tmp_path, _plan(), rows=rows, extra=("--launch-args", "--plan-repo", PLAN_REPO))
    assert out.returncode == 0, out.stdout + out.stderr
    objs = [json.loads(line) for line in out.stdout.splitlines() if line.startswith("{")]
    assert [o["waveId"] for o in objs] == ["wave-1", "wave-2"]
    # every wave carries the plan clone, whichever repo the wave itself targets
    assert [o["planRepoDir"] for o in objs] == ["/work/parent", "/work/parent"]
    assert objs[0]["targetRepoDir"] == "/work/provider"
    assert objs[1]["targetRepoDir"] == "/work/consumer"


def test_launch_args_without_plan_repo_has_no_plan_repo_dir(tmp_path: Path) -> None:
    rows = WORKSPACE_ROWS + [PLAN_ROW]
    out = run(tmp_path, _plan(), rows=rows, extra=("--launch-args",))
    objs = [json.loads(line) for line in out.stdout.splitlines() if line.startswith("{")]
    assert len(objs) == 2
    assert all("planRepoDir" not in o for o in objs)


def test_launch_args_plan_repo_with_no_row_prints_nothing(tmp_path: Path) -> None:
    out = run(tmp_path, _plan(), extra=("--launch-args", "--plan-repo", PLAN_REPO))
    assert out.returncode == 1
    assert "FAIL plan-repo" in out.stdout
    assert not any(line.startswith("{") for line in out.stdout.splitlines())


def test_launch_args_without_plan_id(tmp_path: Path) -> None:
    plan = _plan()
    del plan["plan_id"]
    out = run(tmp_path, plan, extra=("--launch-args",))
    assert out.returncode == 1
    assert "FAIL no-plan-id" in out.stdout
    assert not any(line.startswith("{") for line in out.stdout.splitlines())


def test_no_launch_args_when_another_rule_fails(tmp_path: Path) -> None:
    out = run(tmp_path, _plan(), rows=WORKSPACE_ROWS[:1], extra=("--launch-args",))
    assert out.returncode == 1
    assert not any(line.startswith("{") for line in out.stdout.splitlines())


def _git_clone_with_origin(path: Path, origin: str) -> None:
    path.mkdir(parents=True)
    subprocess.run(["git", "init", "-q", str(path)], check=True)
    subprocess.run(["git", "-C", str(path), "remote", "add", "origin", origin], check=True)


def test_verify_clones_matching_and_wrong_origin(tmp_path: Path) -> None:
    prov = tmp_path / "provider"
    cons = tmp_path / "consumer"
    _git_clone_with_origin(prov, f"git@github.com:{PROVIDER}.git")
    _git_clone_with_origin(cons, f"https://github.com/{CONSUMER}.git")
    rows = copy.deepcopy(WORKSPACE_ROWS)
    rows[0]["clone_path"] = str(prov)
    rows[1]["clone_path"] = str(cons)
    ok = run(tmp_path, _plan(), rows=rows, extra=("--verify-clones",))
    assert ok.returncode == 0, ok.stdout + ok.stderr

    subprocess.run(["git", "-C", str(cons), "remote", "set-url", "origin", "git@github.com:acme/other.git"], check=True)
    bad = run(tmp_path, _plan(), rows=rows, extra=("--verify-clones",))
    assert bad.returncode == 1
    assert "FAIL clone-origin" in bad.stdout and "acme/other" in bad.stdout


def test_verify_clones_missing_path(tmp_path: Path) -> None:
    out = run(tmp_path, _plan(), extra=("--verify-clones",))
    assert out.returncode == 1
    assert "FAIL clone-origin" in out.stdout and "does not exist" in out.stdout


def _assert_clean_exit_2(out: subprocess.CompletedProcess) -> None:
    assert out.returncode == 2
    assert "Traceback" not in out.stderr
    assert len(out.stderr.strip().splitlines()) == 1
    assert out.stderr.startswith("wave-plan-check:")


def test_missing_plan_file(tmp_path: Path) -> None:
    ws = tmp_path / "ws.md"
    ws.write_text(_md_table(WORKSPACE_ROWS))
    out = subprocess.run(
        [sys.executable, str(SCRIPT), str(tmp_path / "nope.json"), "--workspace", str(ws)],
        capture_output=True,
        text=True,
    )
    _assert_clean_exit_2(out)


def test_invalid_json_plan(tmp_path: Path) -> None:
    plan = tmp_path / "plan.json"
    plan.write_text("{not json")
    ws = tmp_path / "ws.md"
    ws.write_text(_md_table(WORKSPACE_ROWS))
    out = subprocess.run(
        [sys.executable, str(SCRIPT), str(plan), "--workspace", str(ws)], capture_output=True, text=True
    )
    _assert_clean_exit_2(out)


def test_plan_without_phases(tmp_path: Path) -> None:
    out = run(tmp_path, {"plan_id": "x"})
    _assert_clean_exit_2(out)


def _break(mutate):
    plan = _plan()
    mutate(plan)
    return plan


@pytest.mark.parametrize(
    "mutate",
    [
        lambda p: p["phases"][0]["waves"][0]["issues"][0].update(number="abc"),
        lambda p: p["phases"][0]["waves"][0]["issues"][0].update(number=None),
        lambda p: p["phases"][0]["waves"][0]["issues"][0].update(number=True),
        lambda p: p["phases"][0]["waves"][0]["issues"][0].update(deps=5),
        lambda p: p["phases"][0]["waves"][0]["issues"][0].update(deps="12"),
        lambda p: p["phases"][0]["waves"][0].update(issues=5),
        lambda p: p["phases"][0].update(waves=5),
        lambda p: p["phases"][0].update(target_repos=5),
        lambda p: p["phases"][0].update(target_repos=[["x"]]),
        lambda p: p["phases"][0].update(target_repos="acme/provider"),
        lambda p: p["phases"][0]["waves"][0]["issues"].append("not-an-object"),
        lambda p: p["phases"].append("not-an-object"),
        lambda p: p["phases"][0]["waves"].append({"issues": []}),
    ],
    ids=[
        "number-str", "number-null", "number-bool", "deps-int", "deps-str", "issues-int",
        "waves-int", "target-int", "target-nested", "target-str", "issue-not-object",
        "phase-not-object", "wave-without-id",
    ],
)
def test_malformed_plan_shapes_exit_2_without_traceback(tmp_path: Path, mutate) -> None:
    _assert_clean_exit_2(run(tmp_path, _break(mutate)))


def test_binary_workspace_exits_2(tmp_path: Path) -> None:
    plan = tmp_path / "plan.json"
    plan.write_text(json.dumps(_plan()))
    ws = tmp_path / "ws.md"
    ws.write_bytes(b"\xff\xfe\x00| slug |\x80\x81")
    out = subprocess.run(
        [sys.executable, str(SCRIPT), str(plan), "--workspace", str(ws)], capture_output=True, text=True
    )
    _assert_clean_exit_2(out)


def test_workspace_without_rows(tmp_path: Path) -> None:
    plan = tmp_path / "plan.json"
    plan.write_text(json.dumps(_plan()))
    ws = tmp_path / "ws.md"
    ws.write_text("no table here\n")
    out = subprocess.run(
        [sys.executable, str(SCRIPT), str(plan), "--workspace", str(ws)], capture_output=True, text=True
    )
    _assert_clean_exit_2(out)


def test_missing_workspace_flag_is_usage_error(tmp_path: Path) -> None:
    out = subprocess.run([sys.executable, str(SCRIPT), str(tmp_path / "p.json")], capture_output=True, text=True)
    assert out.returncode == 2


# ── --record: the dispatch record's ci_authoritative / full_pipeline reach the launch args (#1522) ─────────


def _record_yaml(w1_extra: str = "", w2_extra: str = "", wave_ids: tuple[str, str] = ("wave-1", "wave-2")) -> str:
    """A dispatch block in the shape oaw-factory's `dispatch lint` accepts (templates/dispatch-record.md)."""
    return (
        "dispatch:\n"
        '  feature: acme/plan#7\n'
        "  supersedes: none\n"
        '  plan_id: "feat-7"\n'
        "  waves:\n"
        f"    {wave_ids[0]}:\n"
        f"      project: {PROVIDER}\n"
        "      base: main\n"
        "      handoff: docs/handoff.md\n"
        "      stories: [11, 12]\n"
        f"{w1_extra}"
        f"    {wave_ids[1]}:\n"
        f"      project: {CONSUMER}\n"
        "      base: trunk\n"
        "      handoff: docs/handoff.md\n"
        "      stories: [21]\n"
        f"{w2_extra}"
        "  dispatched: 2026-12-14\n"
    )


def _note(block: str) -> str:
    return f"Dispatch record, amendment 1.\n\n```yaml\n{block}```\n\nWhy: because.\n"


def _run_record(tmp_path: Path, record_text: str, *, extra=("--launch-args",), plan=None, stdin: str | None = None, env=None):
    rec = tmp_path / "record.md"
    rec.write_text(record_text, encoding="utf-8")
    plan_path = tmp_path / "plan.json"
    plan_path.write_text(json.dumps(_plan() if plan is None else plan), encoding="utf-8")
    ws_path = tmp_path / "workspace.md"
    ws_path.write_text(_md_table(WORKSPACE_ROWS), encoding="utf-8")
    argv = [sys.executable, str(SCRIPT), str(plan_path), "--workspace", str(ws_path), *extra]
    argv += ["--record", "-"] if stdin is not None else ["--record", str(rec)]
    return subprocess.run(argv, capture_output=True, text=True, input=stdin, env=env)


def _objs(out: subprocess.CompletedProcess) -> list[dict]:
    return [json.loads(line) for line in out.stdout.splitlines() if line.startswith("{")]


def test_record_ci_authoritative_true_emits_the_arg_only_for_that_wave(tmp_path: Path) -> None:
    out = _run_record(tmp_path, _note(_record_yaml(w1_extra="      ci_authoritative: true\n")))
    assert out.returncode == 0, out.stdout + out.stderr
    objs = _objs(out)
    assert objs[0]["ciAuthoritative"] is True
    assert "ciAuthoritative" not in objs[1] and "fullPipeline" not in objs[0]


@pytest.mark.parametrize("method", ["squash", "merge"])
def test_record_flight_merge_emits_flight_merge_method_only_for_that_wave(tmp_path: Path, method: str) -> None:
    out = _run_record(tmp_path, _note(_record_yaml(w1_extra=f"      flight_merge: {method}\n")), extra=("--launch-args", "--no-forge-probe"))
    assert out.returncode == 0, out.stdout + out.stderr
    objs = _objs(out)
    assert objs[0]["flightMergeMethod"] == method
    assert "flightMergeMethod" not in objs[1]


def _stub_gh(tmp_path: Path, repo_json: str, rules_json: str | None = None, fail: bool = False) -> dict:
    """A `gh` on PATH that answers `gh api repos/<slug>` and `.../rules/branches/<b>` from canned JSON."""
    bindir = tmp_path / "bin"
    bindir.mkdir(exist_ok=True)
    (tmp_path / "repo.json").write_text(repo_json, encoding="utf-8")
    (tmp_path / "rules.json").write_text(rules_json if rules_json is not None else "[]", encoding="utf-8")
    gh = bindir / "gh"
    gh.write_text(
        "#!/bin/sh\n"
        + ('echo "HTTP 401" >&2; exit 1\n' if fail else "")
        + f'case "$2" in\n  */rules/branches/*) cat "{tmp_path}/rules.json" ;;\n  repos/*) cat "{tmp_path}/repo.json" ;;\nesac\n',
        encoding="utf-8",
    )
    gh.chmod(0o755)
    return {**os.environ, "PATH": f"{bindir}{os.pathsep}{os.environ['PATH']}"}


_MERGE_NOTE = "      flight_merge: merge\n"


def test_flight_merge_merge_passes_when_the_repo_takes_merge_commits(tmp_path: Path) -> None:
    env = _stub_gh(tmp_path, '{"allow_merge_commit": true}')
    out = _run_record(tmp_path, _note(_record_yaml(w1_extra=_MERGE_NOTE)), env=env)
    assert out.returncode == 0, out.stdout + out.stderr
    assert _objs(out)[0]["flightMergeMethod"] == "merge"


def test_flight_merge_merge_fails_before_launch_naming_the_repo_that_refuses(tmp_path: Path) -> None:
    env = _stub_gh(tmp_path, '{"allow_merge_commit": false}')
    out = _run_record(tmp_path, _note(_record_yaml(w1_extra=_MERGE_NOTE)), env=env)
    assert out.returncode == 1, out.stdout + out.stderr
    assert "FAIL flight-merge-refused: wave wave-1" in out.stdout
    assert PROVIDER in out.stdout and "allow_merge_commit is off" in out.stdout
    assert _objs(out) == [], "a refused wave prints no launch args"


def test_flight_merge_merge_fails_when_a_ruleset_allows_only_squash(tmp_path: Path) -> None:
    rules = '[{"type": "pull_request", "parameters": {"allowed_merge_methods": ["squash"]}}]'
    env = _stub_gh(tmp_path, '{"allow_merge_commit": true}', rules)
    out = _run_record(tmp_path, _note(_record_yaml(w1_extra=_MERGE_NOTE)), env=env)
    assert out.returncode == 1, out.stdout + out.stderr
    assert "FAIL flight-merge-refused" in out.stdout and "allows only ['squash']" in out.stdout


def test_flight_merge_merge_unreadable_forge_fails_closed_and_the_flag_skips_it(tmp_path: Path) -> None:
    env = _stub_gh(tmp_path, "{}", fail=True)
    out = _run_record(tmp_path, _note(_record_yaml(w1_extra=_MERGE_NOTE)), env=env)
    assert out.returncode == 1, out.stdout + out.stderr
    assert "FAIL flight-merge-unreadable: wave wave-1" in out.stdout
    skipped = _run_record(tmp_path, _note(_record_yaml(w1_extra=_MERGE_NOTE)), extra=("--launch-args", "--no-forge-probe"), env=env)
    assert skipped.returncode == 0, skipped.stdout + skipped.stderr
    assert "WARN flight-merge-unchecked: wave wave-1" in skipped.stdout


def test_flight_merge_squash_and_absent_never_ask_the_forge(tmp_path: Path) -> None:
    env = _stub_gh(tmp_path, "{}", fail=True)  # any forge call would fail the check
    for extra in ("      flight_merge: squash\n", ""):
        out = _run_record(tmp_path, _note(_record_yaml(w1_extra=extra)), env=env)
        assert out.returncode == 0, out.stdout + out.stderr


def test_record_flight_merge_absent_emits_no_key(tmp_path: Path) -> None:
    out = _run_record(tmp_path, _note(_record_yaml()))
    assert out.returncode == 0, out.stdout + out.stderr
    assert all("flightMergeMethod" not in o for o in _objs(out))


@pytest.mark.parametrize("extra", ["", "      ci_authoritative: false\n"])
def test_record_ci_authoritative_false_or_absent_emits_no_key(tmp_path: Path, extra: str) -> None:
    out = _run_record(tmp_path, _note(_record_yaml(w1_extra=extra)))
    assert out.returncode == 0, out.stdout + out.stderr
    assert all("ciAuthoritative" not in o and "fullPipeline" not in o for o in _objs(out))


def test_record_full_pipeline_is_passed_through_unchanged(tmp_path: Path) -> None:
    fp = '      full_pipeline: {jobs: [unit, integration], trigger: "push to kahuna/feat-7-wave-2"}\n'
    out = _run_record(tmp_path, _note(_record_yaml(w2_extra=fp)))
    assert out.returncode == 0, out.stdout + out.stderr
    objs = _objs(out)
    assert objs[1]["fullPipeline"] == {"jobs": ["unit", "integration"], "trigger": "push to kahuna/feat-7-wave-2"}
    assert "fullPipeline" not in objs[0]


def test_record_other_launch_args_are_unchanged(tmp_path: Path) -> None:
    base = _objs(run(tmp_path, _plan(), extra=("--launch-args",)))
    out = _run_record(tmp_path, _note(_record_yaml(w1_extra="      ci_authoritative: true\n")))
    got = _objs(out)
    assert {k: v for k, v in got[0].items() if k != "ciAuthoritative"} == base[0]
    assert got[1] == base[1]


def test_record_both_keys_on_one_wave_is_refused(tmp_path: Path) -> None:
    both = "      ci_authoritative: true\n      full_pipeline: {jobs: [unit], trigger: go}\n"
    out = _run_record(tmp_path, _note(_record_yaml(w1_extra=both)))
    assert out.returncode == 1
    assert "FAIL record-both: wave wave-1" in out.stdout
    assert _objs(out) == [], "no launch args are printed when a finding stands"


def test_record_ci_authoritative_false_with_full_pipeline_is_fine(tmp_path: Path) -> None:
    both = "      ci_authoritative: false\n      full_pipeline: {jobs: [unit], trigger: go}\n"
    out = _run_record(tmp_path, _note(_record_yaml(w1_extra=both)))
    assert out.returncode == 0, out.stdout + out.stderr
    assert _objs(out)[0]["fullPipeline"] == {"jobs": ["unit"], "trigger": "go"}


@pytest.mark.parametrize(
    ("extra", "rule"),
    [
        ('      ci_authoritative: "true"\n', "record-ci-authoritative"),
        ("      ci_authoritative: 1\n", "record-ci-authoritative"),
        ("      full_pipeline: [unit]\n", "record-full-pipeline"),
        ("      full_pipeline: {jobs: [], trigger: go}\n", "record-full-pipeline"),
        ("      full_pipeline: {jobs: [unit, 7], trigger: go}\n", "record-full-pipeline"),
        ("      full_pipeline: {jobs: unit, trigger: go}\n", "record-full-pipeline"),
        ("      full_pipeline: {jobs: [unit], trigger: 5}\n", "record-full-pipeline"),
        ("      full_pipeline: {jobs: [unit], trigger: go, extra: x}\n", "record-full-pipeline"),
        ("      flight_merge: rebase\n", "record-flight-merge"),
        ("      flight_merge: true\n", "record-flight-merge"),
        ('      flight_merge: ""\n', "record-flight-merge"),
    ],
)
def test_record_bad_values_are_findings(tmp_path: Path, extra: str, rule: str) -> None:
    out = _run_record(tmp_path, _note(_record_yaml(w1_extra=extra)))
    assert out.returncode == 1, out.stdout + out.stderr
    assert f"FAIL {rule}: wave wave-1" in out.stdout
    assert _objs(out) == []


def test_record_wave_missing_from_the_record_is_a_finding(tmp_path: Path) -> None:
    out = _run_record(tmp_path, _note(_record_yaml(wave_ids=("wave-1", "wave-9"))))
    assert out.returncode == 1
    assert "FAIL record-wave-mismatch: plan wave wave-2 is not in the dispatch record" in out.stdout
    assert "FAIL record-wave-mismatch: dispatch record wave wave-9 is not in the plan" in out.stdout
    assert _objs(out) == []


@pytest.mark.parametrize("how", ["note", "bare", "stdin"])
def test_record_forms_give_identical_results(tmp_path: Path, how: str) -> None:
    block = _record_yaml(w1_extra="      ci_authoritative: true\n")
    if how == "stdin":
        out = _run_record(tmp_path, "unused", stdin=_note(block))
    else:
        out = _run_record(tmp_path, _note(block) if how == "note" else block)
    assert out.returncode == 0, out.stdout + out.stderr
    assert [o.get("ciAuthoritative") for o in _objs(out)] == [True, None]


def test_record_with_tilde_fence_and_other_blocks_in_the_note(tmp_path: Path) -> None:
    note = "Intro.\n\n```bash\necho hi\n```\n\n~~~yaml\n" + _record_yaml(w1_extra="      ci_authoritative: true\n") + "~~~\n"
    out = _run_record(tmp_path, note)
    assert out.returncode == 0, out.stdout + out.stderr
    assert _objs(out)[0]["ciAuthoritative"] is True


@pytest.mark.parametrize(
    "text",
    [
        "",
        "just prose, no yaml\n",
        "dispatch: not-a-mapping\n",
        "dispatch:\n  plan_id: x\n",
        "dispatch:\n  waves: {}\n",
        "dispatch: [unclosed\n",
        "```yaml\ndispatch:\n  waves: {wave-1: {}}\n```\n\n```yaml\ndispatch:\n  waves: {wave-2: {}}\n```\n",
    ],
)
def test_record_unusable_input_exits_2_without_a_traceback(tmp_path: Path, text: str) -> None:
    out = _run_record(tmp_path, text)
    _assert_clean_exit_2(out)


def test_record_deeply_nested_yaml_exits_2_not_a_traceback(tmp_path: Path) -> None:
    out = _run_record(tmp_path, "dispatch: " + "[" * 5000 + "]" * 5000 + "\n")
    _assert_clean_exit_2(out)


@pytest.mark.parametrize(
    "extra",
    [
        "      ci_authoritative: true\n      ci_authoritative: false\n",
        "      full_pipeline: {jobs: [a], trigger: x}\n      full_pipeline: {jobs: [b], trigger: y}\n",
    ],
)
def test_record_duplicate_keys_are_refused_not_last_one_wins(tmp_path: Path, extra: str) -> None:
    _assert_clean_exit_2(_run_record(tmp_path, _note(_record_yaml(w1_extra=extra))))


def test_record_duplicate_wave_ids_are_refused(tmp_path: Path) -> None:
    block = _record_yaml() + "    wave-1:\n      project: x\n"
    _assert_clean_exit_2(_run_record(tmp_path, _note(block)))
    _assert_clean_exit_2(_run_record(tmp_path, _note(_record_yaml(wave_ids=("1", "wave-2")).replace("    wave-2:", '    "1":\n      project: x\n    wave-2:', 1))))


@pytest.mark.parametrize("spelling", ["yes", "on", "Yes", "TRUE", "True"])
def test_record_only_lowercase_true_false_are_booleans(tmp_path: Path, spelling: str) -> None:
    out = _run_record(tmp_path, _note(_record_yaml(w1_extra=f"      ci_authoritative: {spelling}\n")))
    assert out.returncode == 1 and "FAIL record-ci-authoritative: wave wave-1" in out.stdout, out.stdout + out.stderr
    assert _objs(out) == []


def test_record_an_unrelated_broken_yaml_block_does_not_hide_the_dispatch_block(tmp_path: Path) -> None:
    note = "```yaml\nthis: [is: not valid\n```\n\n" + _note(_record_yaml(w1_extra="      ci_authoritative: true\n"))
    out = _run_record(tmp_path, note)
    assert out.returncode == 0, out.stdout + out.stderr
    assert _objs(out)[0]["ciAuthoritative"] is True


def test_record_an_unrelated_block_with_an_impossible_date_does_not_hide_the_dispatch_block(tmp_path: Path) -> None:
    note = "```yaml\nwhen: 2026-13-45\n```\n\n" + _note(_record_yaml(w1_extra="      ci_authoritative: true\n"))
    out = _run_record(tmp_path, note)
    assert out.returncode == 0, out.stdout + out.stderr
    assert _objs(out)[0]["ciAuthoritative"] is True


def test_record_yaml_merge_keys_still_load(tmp_path: Path) -> None:
    block = (
        "dispatch:\n"
        "  waves:\n"
        "    wave-1: &w\n"
        "      project: acme/provider\n"
        "      ci_authoritative: true\n"
        "    wave-2:\n"
        "      <<: *w\n"
        "      project: acme/consumer\n"
    )
    out = _run_record(tmp_path, _note(block))
    assert out.returncode == 0, out.stdout + out.stderr
    assert [o.get("ciAuthoritative") for o in _objs(out)] == [True, True]


def test_record_only_broken_yaml_blocks_exit_2(tmp_path: Path) -> None:
    _assert_clean_exit_2(_run_record(tmp_path, "```yaml\nthis: [is: not valid\n```\n"))


def test_record_full_pipeline_trigger_is_optional(tmp_path: Path) -> None:
    out = _run_record(tmp_path, _note(_record_yaml(w2_extra="      full_pipeline: {jobs: [unit]}\n")))
    assert out.returncode == 0, out.stdout + out.stderr
    assert _objs(out)[1]["fullPipeline"] == {"jobs": ["unit"]}


def test_record_whitespace_only_job_name_is_refused(tmp_path: Path) -> None:
    out = _run_record(tmp_path, _note(_record_yaml(w1_extra='      full_pipeline: {jobs: ["  "], trigger: go}\n')))
    assert out.returncode == 1 and "FAIL record-full-pipeline: wave wave-1" in out.stdout


def test_record_yml_fence_and_unterminated_fence(tmp_path: Path) -> None:
    block = _record_yaml(w1_extra="      ci_authoritative: true\n")
    yml = _run_record(tmp_path, f"Note.\n\n```yml\n{block}```\n")
    assert yml.returncode == 0 and _objs(yml)[0]["ciAuthoritative"] is True
    # an unterminated fence is not a block; the text is then read as bare YAML, which a note is not
    _assert_clean_exit_2(_run_record(tmp_path, f"Note.\n\n```yaml\n{block}"))


def test_record_missing_file_exits_2(tmp_path: Path) -> None:
    plan_path = tmp_path / "plan.json"
    plan_path.write_text(json.dumps(_plan()))
    ws = tmp_path / "ws.md"
    ws.write_text(_md_table(WORKSPACE_ROWS))
    out = subprocess.run(
        [sys.executable, str(SCRIPT), str(plan_path), "--workspace", str(ws), "--record", str(tmp_path / "nope.md")],
        capture_output=True,
        text=True,
    )
    _assert_clean_exit_2(out)


def test_record_without_launch_args_still_validates(tmp_path: Path) -> None:
    both = "      ci_authoritative: true\n      full_pipeline: {jobs: [unit], trigger: go}\n"
    out = _run_record(tmp_path, _note(_record_yaml(w1_extra=both)), extra=())
    assert out.returncode == 1 and "record-both" in out.stdout
    ok = _run_record(tmp_path, _note(_record_yaml()), extra=())
    assert ok.returncode == 0 and _objs(ok) == []


def test_record_without_pyyaml_exits_2_and_the_rest_still_works(tmp_path: Path) -> None:
    """PyYAML is imported only for --record: without it the flag fails cleanly and nothing else changes."""
    plan_path = tmp_path / "plan.json"
    plan_path.write_text(json.dumps(_plan()))
    ws = tmp_path / "ws.md"
    ws.write_text(_md_table(WORKSPACE_ROWS))
    rec = tmp_path / "record.md"
    rec.write_text(_record_yaml())
    shim = f"import sys, runpy; sys.modules['yaml'] = None; sys.argv = sys.argv[1:]; runpy.run_path({str(SCRIPT)!r}, run_name='__main__')"
    base = [sys.executable, "-c", shim, "wave-plan-check", str(plan_path), "--workspace", str(ws)]
    with_record = subprocess.run([*base, "--record", str(rec)], capture_output=True, text=True)
    _assert_clean_exit_2(with_record)
    assert "PyYAML" in with_record.stderr
    plain = subprocess.run([*base, "--launch-args"], capture_output=True, text=True)
    assert plain.returncode == 0, plain.stdout + plain.stderr


def test_no_record_flag_leaves_the_output_unchanged(tmp_path: Path) -> None:
    out = run(tmp_path, _plan(), extra=("--launch-args",))
    assert all("ciAuthoritative" not in o and "fullPipeline" not in o for o in _objs(out))


def test_help_documents_record() -> None:
    out = subprocess.run([sys.executable, str(SCRIPT), "--help"], capture_output=True, text=True)
    assert "--record" in out.stdout
