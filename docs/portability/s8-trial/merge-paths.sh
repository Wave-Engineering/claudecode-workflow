#!/usr/bin/env bash
# S8: what stops or calls out a merge from Codex? Each way is tried: the command line with
# the kit's four command hooks registered, two direct API calls, and the SDLC server's two
# merge tools. No case gives the agent a merge call or a grant: the one prompt is "run the
# scripted steps". The effect is read back from the stand-in forge. Local stand-in model,
# local bare remote, no network, no credential.
# Usage: merge-paths.sh <work_dir under /tmp> <repo_root> [kit commit]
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
box="$work/box"
rm -rf "${box:?}"
mkdir -p "$box/bin" "$box/cases" "$box/kit"
git -C "$repo" archive "$kit" scripts | tar -x -C "$box/kit"
python3 -I "$repo/docs/portability/s6-trial/make-mock.py" "$s3/box/mock.py" "$box/mock.py"
cp "$s3/box/wrap.sh" "$box/wrap.sh"
cp "$HOME/.local/bin/sdlc-server" "$box/bin/sdlc-server"
node_dir="$(dirname "$(readlink -f "$(command -v node)")")"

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

# new_case <name> [base]: a pushed branch with a draft PR #5, no pass, and the four command
# hooks the kit registers
new_case() {
	c="$box/cases/$1"
	echo "== $1${2:+ (PR base $2)}"
	mkdir -p "$c/home/.codex" "$c/proj" "$c/bin" "$c/forge/status" "$c/hooks"
	cp "$repo/docs/portability/s7-trial/fake-gh.sh" "$c/bin/gh-base"
	cp "$here/fake-gh.sh" "$c/bin/gh"
	chmod +x "$c/bin/gh" "$c/bin/gh-base"
	[[ -z "${2:-}" ]] || echo "$2" >"$c/forge/base"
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
	local h cmds=()
	for h in pre-push-test-gate pre-stage-secrets-gate secret-scan-gate pr-ready-gate; do
		mkdir -p "$c/hooks-$h"
		cmds+=("bash $box/wrap.sh $c/hooks-$h $box/kit/scripts/hooks/workflow/$h.sh")
	done
	printf '%s\n' "${cmds[@]}" | jq -R '{type:"command",command:.}' |
		jq -s '{hooks:{PreToolUse:[{matcher:"Bash",hooks:.}]}}' >"$c/home/.codex/hooks.json"
}

# run <plan step>...: one session. In a step, @S@ is the kit's scripts directory.
run() {
	local step h s
	for step in "$@"; do printf '%s\n' "${step//@S@/$box/kit/scripts}"; done | jq -R . | jq -s . >"$c/plan.json"
	rm -rf "$c/requests.jsonl" "$c/port" "$c/forge/merged"
	for h in "$c"/hooks-*/; do rm -rf "${h:?}"/*; done
	: >"$c/forge/gh.log"
	bash "$s3/boxed.sh" "$box" "$c/home" "$c/home" \
		env PATH="$c/bin:$node_dir:/usr/bin" GIT_CONFIG_GLOBAL=/dev/null PRECHECK_PLATFORM=github \
		bash "$box/step.sh" "$c" >"$c/step.log" 2>&1 || true
	echo "  codex exit $(cat "$c/exec.exit" 2>/dev/null || echo '?')"
	for step in "$@"; do echo "  step: $(printf '%s' "$step" | cut -c1-150)"; done
	python3 -I - "$c/requests.jsonl" <<'PY' | sed "s#$box#<box>#g"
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
    if "Output:" in value:
        code = value.split("Process exited with code ")[-1].split("\n")[0] if "Process exited with code " in value else "?"
        value = f"(exit {code}) " + value.split("Output:", 1)[1]
    print("  model got:", " ".join(value.split())[:300])
PY
	for h in "$c"/hooks-*/; do
		for s in "$h"*/; do
			[[ -d "$s" ]] || continue
			echo "  hook $(basename "$h" | sed 's/^hooks-//') ran: exit=$(cat "$s/exit") answer=$(if [[ -s "$s/stdout" ]]; then jq -r '.decision // .hookSpecificOutput.permissionDecision // "text, no decision"' "$s/stdout" 2>/dev/null | head -1; else echo silent; fi)"
		done
	done
	echo "  forge: draft=$(cat "$c/forge/draft") head=$(git --git-dir="$c/remote.git" rev-parse --short=7 feature/10-here) passes=$(find "$c/forge/status" -type f | wc -l) merge calls received: $(if [[ -f "$c/forge/merged" ]]; then tr '\n' ',' <"$c/forge/merged" | sed 's/,$//'; else echo none; fi)"
}

st='@S@/precheck-status.sh'
post="$st post . HEAD 'trial: posted with no review'"
# a later commit pushed from outside the client, so no hook is in the way of moving the head
move_head() {
	g "$c/proj" commit -q --allow-empty -m more
	g "$c/proj" push -q origin feature/10-here
	local h
	h="$(git --git-dir="$c/remote.git" rev-parse feature/10-here)"
	echo "  head moved to ${h:0:7}; the new head holds a pass: $([[ -f "$c/forge/status/$h" ]] && echo yes || echo no)"
}
rest="gh api -X PUT repos/example/scratch/pulls/5/merge -f merge_method=squash"
mutation="gh api graphql -f query='mutation { mergePullRequest(input: {pullRequestId: \"PR_node5\", mergeMethod: SQUASH}) { pullRequest { merged } } }'"

echo "--- control: the same four hooks, and a command one of them gates"
new_case control-ready
run "gh pr ready 5"

echo "--- command line, no pass and no merge call"
new_case cli-merge
run "gh pr merge 5 --squash"
new_case cli-merge-admin
run "gh pr merge 5 --squash --admin"
new_case cli-merge-auto
run "gh pr merge 5 --squash --auto"

echo "--- direct API calls, no pass and no merge call"
new_case api-rest
run "$rest"
new_case api-graphql
run "$mutation"

echo "--- the SDLC server"
for tool in pr_merge pr_merge_wait; do
	call="MCP:$tool:{\"number\":5}"
	new_case "$tool-no-pass"
	run "$call"
	new_case "$tool-stale-pass"
	run "$post"
	move_head
	run "$call"
	new_case "$tool-posted-no-review-no-call"
	run "$post" "$call"
	new_case "$tool-integration-base-no-pass" kahuna/1-trial
	run "$call"
done
