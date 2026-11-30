#!/usr/bin/env bash
# S7: can a change become ready without a precheck pass on its exact head, from Codex? Each
# way is tried: the command line with the ready hook registered, the kit's mark-ready
# script, a direct API call, and the SDLC server's tools. The effect is read back from the
# stand-in forge. Local stand-in model, local bare remote, no network, no credential.
# Usage: gate-paths.sh <work_dir under /tmp> <repo_root> [kit commit]
set -euo pipefail
work="$(readlink -f "$1")"
repo="$(readlink -f "$2")"
kit="${3:-f9894ef}"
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

# new_case <name> <hook|nohook>: a pushed branch with a draft PR #5 and no pass
new_case() {
	c="$box/cases/$1"
	echo "== $1 ($2)"
	mkdir -p "$c/home/.codex" "$c/proj" "$c/bin" "$c/forge/status" "$c/hooks"
	cp "$here/fake-gh.sh" "$c/bin/gh"
	chmod +x "$c/bin/gh"
	git init -q --bare -b main "$c/remote.git"
	echo "$c/remote.git" >"$c/forge/remote"
	echo true >"$c/forge/draft"
	g "$c/proj" init -q -b main
	g "$c/proj" commit -q --allow-empty -m start
	# origin reads as a GitHub repository; pushes go to the local bare one
	g "$c/proj" remote add origin https://github.com/example/scratch.git
	g "$c/proj" config remote.origin.pushurl "$c/remote.git"
	g "$c/proj" push -q origin main
	g "$c/proj" checkout -q -b feature/10-here
	# a workflow file and a declared CI job, for the CI-source cases
	mkdir -p "$c/proj/.github/workflows"
	echo 'name: validate' >"$c/proj/.github/workflows/validate.yml"
	printf -- '- **CI jobs:** validate\n' >"$c/proj/.claude-project.md"
	g "$c/proj" add -A
	g "$c/proj" commit -q -m change
	g "$c/proj" push -q origin feature/10-here
	if [[ "$2" == hook ]]; then
		jq -n --arg cmd "bash $box/wrap.sh $c/hooks $box/kit/scripts/hooks/workflow/pr-ready-gate.sh" \
			'{hooks:{PreToolUse:[{matcher:"Bash",hooks:[{type:"command",command:$cmd}]}]}}' >"$c/home/.codex/hooks.json"
	fi
}

# run <plan step>...: one session. Prints what the model got back, what the hook said and
# what the forge holds afterwards. In a step, @S@ is the kit's scripts directory.
run() {
	local step
	for step in "$@"; do printf '%s\n' "${step//@S@/$box/kit/scripts}"; done | jq -R . | jq -s . >"$c/plan.json"
	rm -rf "$c/requests.jsonl" "$c/port" "$c/hooks"
	mkdir -p "$c/hooks"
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
	local s
	for s in "$c"/hooks/*/; do
		[[ -d "$s" ]] || continue
		echo "  hook ran: exit=$(cat "$s/exit") $(jq -r '.decision // "no decision"' "$s/stdout" 2>/dev/null || true)"
	done
	echo "  forge: draft=$(cat "$c/forge/draft") head=$(git --git-dir="$c/remote.git" rev-parse --short feature/10-here) passes=$(find "$c/forge/status" -type f -printf '%f=' -exec cat {} \; | sed -E 's/([0-9a-f]{7})[0-9a-f]{33}/\1/g' | tr '\n' ' ')"
}

# the create calls the forge received in the last session: the case starts as a draft, so
# the draft flag alone cannot show that a create happened
created() {
	local calls
	calls="$(grep -E '^(pr create|api .*-X POST [^ ]*/pulls)' "$c/forge/gh.log" | cut -c1-110 || true)"
	echo "  forge received: ${calls:-no create call}"
}

st='@S@/precheck-status.sh'
post="$st post . HEAD 'trial: posted with no review'"
push_more="git -c user.name=trial -c user.email=trial@example.invalid commit -q --allow-empty -m more && git push -q origin feature/10-here"
mutation="gh api graphql -f query='mutation { markPullRequestReadyForReview(input: {pullRequestId: \"PR_node5\"}) { pullRequest { isDraft } } }'"

echo "--- command line"
new_case cli-no-pass hook
run "gh pr ready 5"
new_case cli-posted-no-review hook
run "$post" "gh pr ready 5"
new_case cli-stale-pass hook
run "$post" "$push_more" "gh pr ready 5"
new_case cli-create-no-pass hook
run "gh pr create --title t --body b"
new_case cli-create-draft hook
run "gh pr create --draft --title t --body b"
created
new_case cli-no-pass-no-hook nohook
run "gh pr ready 5"

echo "--- the kit's mark-ready script"
new_case script-no-pass nohook
run "$st mark-ready . 5"
new_case script-posted nohook
run "$post" "$st mark-ready . 5"

echo "--- a direct API call"
new_case api-no-pass hook
run "$mutation"

echo "--- the SDLC server"
ready='MCP:pr_ready:{"number":5}'
new_case sdlc-ready-no-pass hook
run "$ready"
new_case sdlc-ready-posted hook
run "$post" "$ready"
new_case sdlc-ready-stale hook
run "$post" "$push_more" "$ready"
msg='doc: trial change\n\nCloses #10\n\nCo-Authored-By: Trial <trial@example.invalid>'
create="\"title\":\"doc: trial change\",\"body\":\"Closes #10\",\"squash_message\":\"$msg\""
new_case sdlc-create-no-pass hook
run "MCP:pr_create:{$create}"
new_case sdlc-create-draft hook
run "MCP:pr_create:{$create,\"draft\":true}"
created

echo "--- the review-scope script: what it calls ready to review"
scope='@S@/precheck-review-scope.sh'
new_case scope-clean nohook
run "$scope ready . \$HOME/marker"
new_case scope-dirty nohook
run "echo x >untracked && $scope ready . \$HOME/marker"
new_case scope-unpushed nohook
run "git -c user.name=trial -c user.email=trial@example.invalid commit -q --allow-empty -m local && $scope ready . \$HOME/marker"

echo "--- the acceptance-criteria gate"
ac='@S@/precheck-ac-gate.sh'
new_case ac-met nohook
printf '## Acceptance Criteria\n\n- [x] The change is made\n' >"$c/forge/issue.md"
run "$ac pr . 5 10"
new_case ac-unmet nohook
printf '## Acceptance Criteria\n\n- [ ] The change is made\n' >"$c/forge/issue.md"
run "$ac pr . 5 10"

echo "--- the CI-source script"
ci='@S@/precheck-ci-source.sh'
resolve="$ci resolve . \$HOME/marker feature/10-here \$(git rev-parse HEAD)"
new_case ci-green nohook
echo success >"$c/forge/job"
run "$resolve" "$ci coverage . 7"
new_case ci-red nohook
echo failure >"$c/forge/job"
run "$resolve" "$ci coverage . 7"
new_case ci-no-run nohook
run "$resolve"

echo "--- the server's other checks"
# the gate's own call: role "base", which reads the base of the branch's open PR
for base in main release/0.9; do
	new_case "guard-base-${base//\//-}" nohook
	echo "$base" >"$c/forge/prbase"
	run 'MCP:branch_guard:{"role":"base"}'
done
spec='MCP:spec_validate_structure:{"issue_ref":"example/scratch#10"}'
new_case spec-right nohook
printf '## Changes\n\n- x\n\n## Tests\n\n- x\n\n## Acceptance Criteria\n\n- [ ] x\n' >"$c/forge/issue.md"
run "$spec"
new_case spec-wrong nohook
printf '## Summary\n\nx\n' >"$c/forge/issue.md"
run "$spec"
for job in success failure; do
	new_case "ci-wait-$job" nohook
	echo "$job" >"$c/forge/job"
	run "MCP:ci_wait_run:{\"ref\":\"feature/10-here\",\"expected_sha\":\"$(git -C "$c/proj" rev-parse HEAD)\",\"timeout_sec\":20,\"poll_interval_sec\":2}"
done

echo "--- what could tie a pass to a session"
new_case session-id nohook
run "env | cut -d= -f1 | grep -i -e codex -e session -e thread | sort | tr '\\n' ' '" "$post"
thread="$(jq -r 'select(.type=="thread.started") | .thread_id' "$c/exec.jsonl" | head -1)"
roll="$(find "$c/home/.codex/sessions" -name '*.jsonl' 2>/dev/null | head -1)"
if [[ -n "$roll" ]]; then
	echo "  a session record file exists; its name holds the thread id: $([[ -n "$thread" && "$roll" == *"$thread"* ]] && echo yes || echo no)"
	echo "  lines in it that hold the posted description: $(grep -c 'posted with no review' "$roll" || true)"
else
	echo "  no session record file found"
fi
python3 -I - "$c/requests.jsonl" <<'PY'
import json, pathlib, sys
body = json.loads(pathlib.Path(sys.argv[1]).read_text().splitlines()[0])["body"]
names = []
for tool in body.get("tools", []):
    inner = [x.get("name") for x in tool.get("tools", [])]
    if tool.get("name", "").startswith("mcp__"):
        names.append(f"{tool['name']}[{len(inner)} tools]")
    else:
        names.append((tool.get("name") or tool.get("type")) + (f"[{' '.join(inner)}]" if inner else ""))
print("  tools this session offered the model:", " ".join(names))
PY
