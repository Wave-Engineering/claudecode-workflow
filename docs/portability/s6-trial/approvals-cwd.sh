#!/usr/bin/env bash
# S6: which settings let the SDLC tools run with no bypass flag, and which directory's
# branch ibm checks when the work is in another worktree. Local stand-in model, fake gh,
# scratch repositories, no network, no credential.
# Usage: approvals-cwd.sh <work_dir under /tmp> <repo_root>
set -euo pipefail
work="$(readlink -f "$1")"
repo="$(readlink -f "$2")"
here="$(cd "$(dirname "$0")" && pwd)"
[[ "$work" == /tmp/* ]] || {
	echo "work dir must be under /tmp" >&2
	exit 1
}
s3="$repo/docs/portability/s3-trial"
box="$work/box"
rm -rf "${box:?}"
mkdir -p "$box/bin" "$box/cases"
python3 -I "$here/make-mock.py" "$s3/box/mock.py" "$box/mock.py"
cp "$HOME/.local/bin/sdlc-server" "$box/bin/sdlc-server"
node_dir="$(dirname "$(readlink -f "$(command -v node)")")"

# The stand-in forge. Issue 7 is open. Every call is logged.
cat >"$box/bin/gh" <<'INNER'
#!/usr/bin/env bash
echo "args=[$*] cwd=$PWD" >>"$(dirname "$0")/../gh.log"
case "$1 $2" in
"issue view") echo '{"number":'"$3"',"title":"open one","state":"OPEN","url":"https://example.invalid/'"$3"'","body":"","labels":[]}' ;;
"pr list" | "label list") echo '[]' ;;
*)
	echo "fake gh: unhandled: $*" >&2
	exit 1
	;;
esac
INNER
chmod +x "$box/bin/gh"

cat >"$box/step.sh" <<INNER
#!/usr/bin/env bash
set -uo pipefail
c="\$1"
python3 -I "$box/mock.py" "\$c/plan.json" "\$c/port" "\$c/requests.jsonl" &
mock=\$!
for _ in \$(seq 100); do
	[[ -s "\$c/port" ]] && break
	python3 -c 'import time; time.sleep(0.1)'
done
{
	printf 'model = "stand-in"\nmodel_provider = "standin"\n'
	printf '[model_providers.standin]\nname = "standin"\nbase_url = "http://127.0.0.1:%s/v1"\nwire_api = "responses"\n' "\$(cat "\$c/port")"
	printf '[mcp_servers.sdlc-server]\ncommand = "$box/bin/sdlc-server"\nrequired = true\n'
	cat "\$c/extra.toml"
} >"\$HOME/.codex/config.toml"
cd "\$c/proj" || exit 1
timeout 90 codex exec \$(cat "\$c/flags") --json "run the scripted steps" \
	</dev/null >"\$c/exec.jsonl" 2>"\$c/exec.err"
echo "\$?" >"\$c/exec.exit"
kill "\$mock" 2>/dev/null
INNER

g() { git -C "$1" -c user.name=trial -c user.email=trial@example.invalid "${@:2}"; }

# new_case <name> <branch checked out where the server starts>
new_case() {
	c="$box/cases/$1"
	mkdir -p "$c/home/.codex" "$c/proj"
	g "$c/proj" init -q -b main
	g "$c/proj" commit -q --allow-empty -m start
	g "$c/proj" remote add origin git@github.com:example/scratch.git
	[[ "$2" == main ]] || g "$c/proj" checkout -q -b "$2"
}

# run <flags> <extra toml> <plan step>...
run() {
	printf '%s' "$1" >"$c/flags"
	printf '%b' "$2" >"$c/extra.toml"
	shift 2
	jq -n '$ARGS.positional' --args "$@" >"$c/plan.json"
	: >"$box/gh.log"
	bash "$s3/boxed.sh" "$box" "$c/home" "$c/home" \
		env PATH="$box/bin:$node_dir:/usr/bin" \
		bash "$box/step.sh" "$c" >"$c/step.log" 2>&1 || true
	echo "  codex exit $(cat "$c/exec.exit" 2>/dev/null || echo '?')"
	python3 -I - "$c/requests.jsonl" <<'PY'
import json, pathlib, sys
p = pathlib.Path(sys.argv[1])
out = {}
lines = p.read_text().splitlines() if p.exists() else []
if lines:
    tools = json.loads(lines[0])["body"].get("tools", [])
    names = [x.get("name") for t in tools if t.get("name") == "mcp__sdlc_server" for x in t.get("tools", [])]
    print(f"  first request offered {len(names)} SDLC tools" + (f": {' '.join(names)}" if len(names) < 10 else ""))
for line in lines:
    for item in json.loads(line)["body"].get("input", []):
        if item.get("type") == "function_call_output":
            out[item["call_id"]] = item.get("output")
if not out:
    print("  no tool output was sent back to the model")
for value in out.values():
    if not isinstance(value, str):
        value = " ".join(x.get("text", "") for x in value if not x.get("text", "").startswith("Wall time"))
    print("  model got:", value.replace("\n", " ")[:330])
PY
	# the server's own release lookup is left out here; ibm-calls.sh shows it
	grep -v 'releases/latest' "$box/gh.log" | sed "s#$box#<box>#g; s/^/  gh: /" || true
	grep -i 'error' "$c/exec.err" | grep -v 'PATH aliases' | head -3 | cut -c1-200 | sed 's/^/  stderr: /' || true
}

ibm='MCP:ibm:{}'
labels='MCP:label_list:{}'
server='default_tools_approval_mode = "approve"\n'
one_tool='[mcp_servers.sdlc-server.tools.ibm]\napproval_mode = "approve"\n'
full=--dangerously-bypass-approvals-and-sandbox

echo "== approvals: nothing set (two calls)"
new_case none feature/7-x
run '' '' "$ibm" "$labels"
echo "== approvals: the whole server set to approve"
new_case server feature/7-x
run '' "$server" "$ibm" "$labels"
echo "== approvals: only ibm set to approve"
new_case one-tool feature/7-x
run '' "$one_tool" "$ibm" "$labels"
echo "== approvals: the whole server set to auto"
new_case auto feature/7-x
run '' 'default_tools_approval_mode = "auto"\n' "$ibm" "$labels"
echo "== allowlist: only ibm exposed, the server approved"
new_case allowlist feature/7-x
run '' "enabled_tools = [\"ibm\"]\n${server}" "$ibm" "$labels"
echo "== allowlist: only ibm exposed, run with the bypass flag"
new_case allowlist-bypass feature/7-x
run "$full" 'enabled_tools = ["ibm"]\n' "$ibm" "$labels"
echo "== approvals: a value that does not exist"
new_case bad-value feature/7-x
run '' 'default_tools_approval_mode = "no-such-value"\n' "$ibm"

# The server is started in proj. A second worktree holds the branch the work is on.
echo "== worktree: server directory on main, work on feature/7-x in another worktree"
new_case wt-right main
g "$c/proj" worktree add -q -b feature/7-x "$c/proj/../wt"
run "$full" '' "$ibm"
echo "== worktree: server directory on feature/7-x, work on a branch with no issue number"
new_case wt-wrong feature/7-x
g "$c/proj" worktree add -q -b feature/nothing "$c/proj/../wt"
run "$full" '' "$ibm"
echo "== worktree: the same, naming the work branch in the call"
new_case wt-named feature/7-x
g "$c/proj" worktree add -q -b feature/nothing "$c/proj/../wt"
run "$full" '' 'MCP:ibm:{"branch":"feature/nothing"}'
