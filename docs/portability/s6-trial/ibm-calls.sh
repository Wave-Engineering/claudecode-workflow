#!/usr/bin/env bash
# S6: call the SDLC server's ibm tool from Codex, with a fake gh that logs each call and
# whether it saw a token variable. Scratch repository, no network.
# Usage: ibm-calls.sh <work_dir under /tmp> <repo_root>
set -euo pipefail
work="$(readlink -f "$1")"
repo="$(readlink -f "$2")"
here="$(cd "$(dirname "$0")" && pwd)"
[[ "$work" == /tmp/* ]] || exit 1
s3="$repo/docs/portability/s3-trial"
box="$work/box"
rm -rf "${box:?}"
mkdir -p "$box/bin" "$box/cases"
python3 -I "$here/make-mock.py" "$s3/box/mock.py" "$box/mock.py"
cp "$HOME/.local/bin/sdlc-server" "$box/bin/sdlc-server"
node_dir="$(dirname "$(readlink -f "$(command -v node)")")"

# The stand-in forge. Issue 7 is open, issue 8 is closed, any other number is missing.
cat >"$box/bin/gh" <<'INNER'
#!/usr/bin/env bash
echo "args=[$*] cwd=$PWD token=${GH_TOKEN:+present}" >>"$(dirname "$0")/../gh.log"
case "$1 $2" in
"issue view")
	case "$3" in
	7) echo '{"number":7,"title":"open one","state":"OPEN","url":"https://example.invalid/7","body":"","labels":[]}' ;;
	8) echo '{"number":8,"title":"closed one","state":"CLOSED","url":"https://example.invalid/8","body":"","labels":[]}' ;;
	*)
		echo "GraphQL: Could not resolve to an Issue with the number of $3." >&2
		exit 1
		;;
	esac
	;;
"pr list") echo '[]' ;;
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

# one <name> <branch> <flags> <extra toml> <plan step>
one() {
	local c="$box/cases/$1"
	mkdir -p "$c/home/.codex" "$c/proj"
	git init -q -b main "$c/proj"
	git -C "$c/proj" -c user.name=trial -c user.email=trial@example.invalid commit -q --allow-empty -m start
	git -C "$c/proj" remote add origin git@github.com:example/scratch.git
	[[ "$2" == main ]] || git -C "$c/proj" checkout -q -b "$2"
	printf '%s' "$3" >"$c/flags"
	printf '%b' "$4" >"$c/extra.toml"
	jq -n --arg s "$5" '[$s]' >"$c/plan.json"
	: >"$box/gh.log"
	bash "$s3/boxed.sh" "$box" "$c/home" "$c/home" \
		env PATH="$box/bin:$node_dir:/usr/bin" GH_TOKEN=made-up-not-a-token \
		bash "$box/step.sh" "$c" >"$c/step.log" 2>&1 || true
	echo "== $1 (branch $2) codex exit $(cat "$c/exec.exit" 2>/dev/null || echo '?')"
	python3 -I - "$c/requests.jsonl" <<'PY'
import json, pathlib, sys
p = pathlib.Path(sys.argv[1])
out = {}
for line in p.read_text().splitlines() if p.exists() else []:
    for item in json.loads(line)["body"].get("input", []):
        if item.get("type") == "function_call_output":
            out[item["call_id"]] = item.get("output")
if not out:
    print("  no tool output was sent back to the model")
for value in out.values():
    print("  model got:", (value if isinstance(value, str) else json.dumps(value))[:420])
PY
	sed 's/^/  gh: /' "$box/gh.log" | sed "s#$box#<box>#g"
}

full=--dangerously-bypass-approvals-and-sandbox
call='MCP:ibm:{}'
one right-open feature/7-x "$full" '' "$call"
one wrong-protected main "$full" '' "$call"
one wrong-no-number feature/x "$full" '' "$call"
one wrong-missing-issue feature/9-x "$full" '' "$call"
one closed-issue feature/8-x "$full" '' "$call"
one token-forwarded feature/7-x "$full" 'env_vars = ["GH_TOKEN"]\n' "$call"
# no bypass flag: what the default settings of a non-interactive run do with the same call
one default-approvals feature/7-x '' '' "$call"
