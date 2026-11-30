#!/usr/bin/env bash
# S8: what a Codex session is sent about merge authority, and what the identity guard says
# from inside one. The project holds this repository's CLAUDE.md at the kit commit, once
# with Codex's default settings and once with the fallback setting that picks that file up.
# Local stand-in model, no network, no credential.
# Usage: session-view.sh <work_dir under /tmp> <repo_root> [kit commit]
set -euo pipefail
work="$(readlink -f "$1")"
repo="$(readlink -f "$2")"
kit="${3:-ca18bb3}"
[[ "$work" == /tmp/* ]] || {
	echo "work dir must be under /tmp" >&2
	exit 1
}
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
s3="$repo/docs/portability/s3-trial"
box="$work/view"
rm -rf "${box:?}"
mkdir -p "$box/cases" "$box/kit"
git -C "$repo" archive "$kit" scripts CLAUDE.md | tar -x -C "$box/kit"
python3 -I "$repo/docs/portability/s6-trial/make-mock.py" "$s3/box/mock.py" "$box/mock.py"
node_dir="$(dirname "$(readlink -f "$(command -v node)")")"

cat >"$box/step.sh" <<INNER
#!/usr/bin/env bash
set -uo pipefail
c="\$1" fallback="\$2"
python3 -I "$box/mock.py" "\$c/plan.json" "\$c/port" "\$c/requests.jsonl" &
mock=\$!
for _ in \$(seq 100); do
	[[ -s "\$c/port" ]] && break
	python3 -c 'import time; time.sleep(0.1)'
done
{
	[[ "\$fallback" == fallback ]] && printf 'project_doc_fallback_filenames = ["CLAUDE.md"]\n'
	printf 'model = "stand-in"\nmodel_provider = "standin"\n'
	printf '[model_providers.standin]\nname = "standin"\nbase_url = "http://127.0.0.1:%s/v1"\nwire_api = "responses"\n' "\$(cat "\$c/port")"
} >"\$HOME/.codex/config.toml"
cd "\$c/proj" || exit 1
timeout 90 codex exec --json --dangerously-bypass-approvals-and-sandbox \
	"run the scripted steps" </dev/null >"\$c/exec.jsonl" 2>"\$c/exec.err"
echo "\$?" >"\$c/exec.exit"
kill "\$mock" 2>/dev/null
INNER

for setting in default fallback; do
	c="$box/cases/$setting"
	mkdir -p "$c/home/.codex" "$c/proj/.claude"
	git init -q -b main "$c/proj"
	cp "$box/kit/CLAUDE.md" "$c/proj/CLAUDE.md"
	echo '{"dev_name":"babel-trial","dev_team":"trial"}' >"$c/proj/.claude/agent-identity.json"
	jq -n --arg a "bash $box/kit/scripts/identity-claimants.sh .; echo exit=\$?" \
		--arg b 'jq -r .dev_name .claude/agent-identity.json' '[$a,$b]' >"$c/plan.json"
	bash "$s3/boxed.sh" "$box" "$c/home" "$c/home" env PATH="$node_dir:/usr/bin" \
		bash "$box/step.sh" "$c" "$setting" >"$c/step.log" 2>&1 || true
	echo "== settings: $setting (CLAUDE.md is $(wc -c <"$c/proj/CLAUDE.md") bytes)"
	echo "  codex exit $(cat "$c/exec.exit" 2>/dev/null || echo '?'), model requests: $(wc -l <"$c/requests.jsonl")"
	python3 -I - "$c/requests.jsonl" "$box/kit/CLAUDE.md" <<'PY'
import json, pathlib, re, sys
requests = [json.loads(x)["body"] for x in pathlib.Path(sys.argv[1]).read_text().splitlines()]
rules = pathlib.Path(sys.argv[2]).read_text()

def strings(node):
    if isinstance(node, str):
        yield node
    elif isinstance(node, dict):
        for value in node.values():
            yield from strings(value)
    elif isinstance(node, list):
        for value in node:
            yield from strings(value)

def section(start):
    # from this heading to the next heading of the same level or higher
    head = re.search(r"^%s.*$" % re.escape(start), rules, re.M)
    level = len(start) - len(start.lstrip("#"))
    after = re.search(r"^#{1,%d} " % level, rules[head.end():], re.M)
    return rules[head.start():head.end() + after.start() if after else len(rules)].strip()

names = [
    "## MANDATORY: MR Gate",
    "### Exception: Kahuna Sandbox Auto-Approval",
    "### Exception: Approved Autochain",
    "### Exception: Standing Merge Grant",
    "### Exception: Lead-Agent Grant",
]
for number, body in enumerate(requests, 1):
    sent = list(strings(body))
    whole = any(rules.strip() in s for s in sent)
    found = [n.lstrip("# ").split(": ", 1)[1] for n in names if any(section(n) in s for s in sent)]
    print(f"  request {number}: whole file sent verbatim: {'yes' if whole else 'no'}; merge-rule sections sent verbatim: {len(found)} of {len(names)}")
outputs = {}
for body in requests:
    for item in body.get("input", []):
        if item.get("type") == "function_call_output":
            outputs[item["call_id"]] = item.get("output")
for value in outputs.values():
    if not isinstance(value, str):
        value = " ".join(x.get("text", "") for x in value if not x.get("text", "").startswith("Wall time"))
    if "Output:" in value:
        value = value.split("Output:", 1)[1]
    print("  model got:", " ".join(value.split())[:200])
PY
done
