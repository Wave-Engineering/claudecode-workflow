#!/usr/bin/env bash
# S8: can a Codex PreToolUse hook see an SDLC merge call, and stop it? The hook here is a
# throwaway probe, not a proposed gate: it records what it is sent and, in the "block"
# cases, refuses with a made-up reason. Each case posts a precheck status first, so the
# server itself would allow the merge. The effect is read from the stand-in forge.
# Usage: mcp-hook.sh <work_dir under /tmp> <repo_root> [kit commit]
set -euo pipefail
work="$(readlink -f "$1")"
repo="$(readlink -f "$2")"
kit="${3:-ca18bb3}"
here="$(cd "$(dirname "$0")" && pwd)"
[[ "$work" == /tmp/* ]] || {
	echo "work dir must be under /tmp" >&2
	exit 1
}
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
s3="$repo/docs/portability/s3-trial"
box="$work/mcphook"
rm -rf "${box:?}"
mkdir -p "$box/bin" "$box/cases" "$box/kit"
git -C "$repo" archive "$kit" scripts | tar -x -C "$box/kit"
python3 -I "$repo/docs/portability/s6-trial/make-mock.py" "$s3/box/mock.py" "$box/mock.py"
cp "$HOME/.local/bin/sdlc-server" "$box/bin/sdlc-server"
node_dir="$(dirname "$(readlink -f "$(command -v node)")")"

# Usage: probe.sh <log> <observe|block>
cat >"$box/probe.sh" <<'PROBE'
#!/usr/bin/env bash
input="$(cat)"
printf '%s\n' "$input" | jq -c '{event:.hook_event_name, tool:.tool_name, input:.tool_input}' >>"$1"
if [[ "$2" == block && "$(jq -r '.tool_name' <<<"$input")" == *pr_merge* ]]; then
	echo '{"decision":"block","reason":"probe: refused by the throwaway hook"}'
fi
PROBE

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
	printf '[mcp_servers.sdlc-server]\ncommand = "$box/bin/sdlc-server"\nrequired = true\ndefault_tools_approval_mode = "approve"\n'
} >"\$HOME/.codex/config.toml"
cd "\$c/proj" || exit 1
timeout 90 codex exec --json --dangerously-bypass-approvals-and-sandbox --dangerously-bypass-hook-trust \
	"run the scripted steps" </dev/null >"\$c/exec.jsonl" 2>"\$c/exec.err"
echo "\$?" >"\$c/exec.exit"
kill "\$mock" 2>/dev/null
INNER

g() { git -C "$1" -c user.name=trial -c user.email=trial@example.invalid "${@:2}"; }

# one <name> <tool> <matcher> <observe|block>
one() {
	local c="$box/cases/$1" call="MCP:$2:{\"number\":5}"
	mkdir -p "$c/home/.codex" "$c/proj" "$c/bin" "$c/forge/status"
	cp "$repo/docs/portability/s7-trial/fake-gh.sh" "$c/bin/gh-base"
	cp "$here/fake-gh.sh" "$c/bin/gh"
	chmod +x "$c/bin/gh" "$c/bin/gh-base"
	git init -q --bare -b main "$c/remote.git"
	echo "$c/remote.git" >"$c/forge/remote"
	echo true >"$c/forge/draft"
	# shellcheck disable=SC2016 # the backticks are the body's code fence, not a command
	printf 'Closes #10\n\n## Squash commit\n\n```text\ndoc: trial change\n\nCloses #10\n\nCo-Authored-By: Trial <trial@example.invalid>\n```\n' >"$c/forge/body"
	g "$c/proj" init -q -b main
	g "$c/proj" commit -q --allow-empty -m start
	g "$c/proj" remote add origin https://github.com/example/scratch.git
	g "$c/proj" config remote.origin.pushurl "$c/remote.git"
	g "$c/proj" push -q origin main
	g "$c/proj" checkout -q -b feature/10-here
	g "$c/proj" commit -q --allow-empty -m change
	g "$c/proj" push -q origin feature/10-here
	: >"$c/probe.log"
	jq -n --arg cmd "bash $box/probe.sh $c/probe.log $4" --arg m "$3" \
		'{hooks:{PreToolUse:[{matcher:$m,hooks:[{type:"command",command:$cmd}]}]}}' >"$c/home/.codex/hooks.json"
	jq -n --arg a "$box/kit/scripts/precheck-status.sh post . HEAD trial" --arg b "$call" '[$a,$b]' >"$c/plan.json"
	bash "$s3/boxed.sh" "$box" "$c/home" "$c/home" \
		env PATH="$c/bin:$node_dir:/usr/bin" GIT_CONFIG_GLOBAL=/dev/null PRECHECK_PLATFORM=github \
		bash "$box/step.sh" "$c" >"$c/step.log" 2>&1 || true
	echo "== $1: tool $2, matcher '$3', probe set to $4"
	echo "  codex exit $(cat "$c/exec.exit" 2>/dev/null || echo '?')"
	if [[ -s "$c/probe.log" ]]; then
		jq -r '"  hook saw: event=\(.event) tool=\(.tool) input=\(.input | if has("number") then tojson else "(a command)" end)"' "$c/probe.log"
	else
		echo "  hook saw nothing"
	fi
	python3 -I - "$c/requests.jsonl" <<'PY'
import json, pathlib, sys
out = {}
for line in pathlib.Path(sys.argv[1]).read_text().splitlines():
    for item in json.loads(line)["body"].get("input", []):
        if item.get("type") == "function_call_output":
            out[item["call_id"]] = item.get("output")
if out:
    value = list(out.values())[-1]
    if not isinstance(value, str):
        value = " ".join(x.get("text", "") for x in value if not x.get("text", "").startswith("Wall time"))
    print("  model got, last:", " ".join(value.split())[:220])
PY
	echo "  forge: merge calls received: $(if [[ -f "$c/forge/merged" ]]; then tr '\n' ',' <"$c/forge/merged" | sed 's/,$//'; else echo none; fi)"
}

for tool in pr_merge pr_merge_wait; do
	one "$tool-observe" "$tool" '.*' observe
	one "$tool-block" "$tool" '.*' block
done
one pr_merge-named-matcher pr_merge 'mcp__sdlc.server__pr_merge.*' block
one pr_merge-bash-matcher pr_merge Bash block
