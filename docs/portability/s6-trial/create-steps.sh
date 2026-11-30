#!/usr/bin/env bash
# S6: branch_create, work_item and pr_create called from Codex. A pass and a stop case for
# each, then the same calls when the work is in another worktree. The effect is read back
# from the repositories and the fake gh's log. Local stand-in model, local bare remote, no
# network, no credential.
# Usage: create-steps.sh <work_dir under /tmp> <repo_root>
set -euo pipefail
work="$(readlink -f "$1")"
repo="$(readlink -f "$2")"
here="$(cd "$(dirname "$0")" && pwd)"
[[ "$work" == /tmp/* ]] || {
	echo "work dir must be under /tmp" >&2
	exit 1
}
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
s3="$repo/docs/portability/s3-trial"
box="$work/box"
rm -rf "${box:?}"
mkdir -p "$box/bin" "$box/cases"
python3 -I "$here/make-mock.py" "$s3/box/mock.py" "$box/mock.py"
cp "$HOME/.local/bin/sdlc-server" "$box/bin/sdlc-server"
node_dir="$(dirname "$(readlink -f "$(command -v node)")")"

# The stand-in forge. It logs each call with the directory it was made from.
cat >"$box/bin/gh" <<'INNER'
#!/usr/bin/env bash
printf 'args=[%s] cwd=%s\n' "$(printf '%s ' "$@" | tr '\n' ' ' | cut -c1-150)" "$PWD" >>"$(dirname "$0")/../gh.log"
url=https://github.com/example/scratch
# the head branch of a new PR comes after the long body, so it gets a line of its own
prev=""
for a in "$@"; do
	[[ "$prev" == --head ]] && echo "pr head given to gh: $a" >>"$(dirname "$0")/../gh.log"
	prev="$a"
done
case "$1 $2" in
"repo view") echo main ;;
"issue edit") : ;;
"issue create")
	case "$*" in
	*no-such-label*)
		echo "could not add label: 'no-such-label' not found" >&2
		exit 1
		;;
	esac
	echo "$url/issues/21"
	;;
"pr create") echo "$url/pull/5" ;;
"pr view") echo '{"number":5,"url":"'"$url"'/pull/5","state":"OPEN","headRefName":"as-logged","baseRefName":"main"}' ;;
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
	printf '[mcp_servers.sdlc-server]\ncommand = "$box/bin/sdlc-server"\nrequired = true\ndefault_tools_approval_mode = "approve"\n'
} >"\$HOME/.codex/config.toml"
cd "\$c/proj" || exit 1
timeout 90 codex exec --json "run the scripted steps" </dev/null >"\$c/exec.jsonl" 2>"\$c/exec.err"
echo "\$?" >"\$c/exec.exit"
kill "\$mock" 2>/dev/null
INNER

g() { git -C "$1" -c user.name=trial -c user.email=trial@example.invalid "${@:2}"; }

# new_case <name> <branch checked out where the server starts>
new_case() {
	c="$box/cases/$1"
	echo "== $1 (server directory starts on $2)"
	mkdir -p "$c/home/.codex" "$c/proj"
	git init -q --bare -b main "$c/remote.git"
	g "$c/proj" init -q -b main
	g "$c/proj" commit -q --allow-empty -m start
	g "$c/proj" remote add origin "$c/remote.git"
	g "$c/proj" push -q origin main
	[[ "$2" == main ]] || g "$c/proj" checkout -q -b "$2"
}
add_worktree() { g "$c/proj" worktree add -q -b "$1" "$c/proj/../wt" main; }
state() {
	local d
	for d in proj wt; do
		[[ -d "$c/$d" ]] && echo "  $1 $d is on $(git -C "$c/$d" branch --show-current)"
	done
	return 0
}

# call <tool> <json arguments>
call() {
	jq -n --arg s "MCP:$1:$2" '[$s]' >"$c/plan.json"
	: >"$box/gh.log"
	rm -f "$c/requests.jsonl" "$c/port"
	state before
	bash "$s3/boxed.sh" "$box" "$c/home" "$c/home" \
		env PATH="$box/bin:$node_dir:/usr/bin" GIT_CONFIG_GLOBAL=/dev/null \
		bash "$box/step.sh" "$c" >"$c/step.log" 2>&1 || true
	echo "  call $1, codex exit $(cat "$c/exec.exit" 2>/dev/null || echo '?')"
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
    if not isinstance(value, str):
        value = " ".join(x.get("text", "") for x in value if not x.get("text", "").startswith("Wall time"))
    print("  model got:", value.replace("\n", " ")[:330])
PY
	grep -v 'releases/latest' "$box/gh.log" | sed "s#$box#<box>#g; s/^/  gh: /" || true
	state after
}

msg='doc: trial change\n\nCloses #10\n\nCo-Authored-By: Trial <trial@example.invalid>'
pr="{\"title\":\"doc: trial change\",\"body\":\"Closes #10\",\"squash_message\":\"$msg\",\"draft\":true}"

new_case branch-right main
call branch_create '{"branch":"feature/9-new"}'
new_case branch-wrong-name main
call branch_create '{"branch":"feature/new"}'
new_case branch-wrong-dirty main
echo x >"$c/proj/untracked"
call branch_create '{"branch":"feature/9-new"}'

new_case issue-right main
call work_item '{"type":"doc","title":"doc: trial","body":"## Summary\n\ntrial"}'
new_case issue-wrong-label main
call work_item '{"type":"doc","title":"doc: trial","body":"## Summary\n\ntrial","labels":["no-such-label"]}'

new_case pr-right feature/10-here
call pr_create "$pr"
new_case pr-wrong-no-squash feature/10-here
call pr_create '{"title":"doc: trial change","body":"Closes #10","draft":true}'

# Worktrees: the server directory belongs to one piece of work, the agent's to another.
new_case branch-from-worktree feature/7-other-work
add_worktree feature/8-agent-work
call branch_create '{"branch":"feature/9-new"}'
new_case pr-from-worktree feature/7-other-work
add_worktree feature/10-agent-work
call pr_create "$pr"
