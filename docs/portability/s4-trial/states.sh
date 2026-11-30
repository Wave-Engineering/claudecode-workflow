#!/usr/bin/env bash
# S4: what each signal shows for five hook states, with trust recorded in a throwaway
# client config and NO trust bypass flag.
# Usage: states.sh <s3_trial_work_dir> <repo_root>
# The first argument holds export/, home-pristine/ and a copy of the S3 harness.
set -euo pipefail
S3="$(readlink -f "$1")"
repo="$(readlink -f "$2")"
here="$(cd "$(dirname "$0")" && pwd)"
[[ "$S3" == /tmp/* && "$here" == /tmp/* ]] || {
	echo "work dirs must be under /tmp" >&2
	exit 1
}
harness="$repo/docs/portability/s3-trial"
box="$S3/box"

for state in trusted untrusted removed changed inert missing; do
	c="$box/cases/s4-$state"
	rm -rf "${c:?}"
	mkdir -p "$c/home/.codex" "$c/out" "$c/proj"
	cp -a "$S3/home-pristine/." "$c/home/"
	hooks="$c/home/.claude/scripts/hooks/workflow"
	# links in ~/.local/bin point at the pristine home; re-point them at this case's home
	for l in "$c/home/.local/bin/"*; do
		[[ -L "$l" ]] || continue
		target="$(readlink "$l")"
		ln -sfn "${target/"$S3/home-pristine"/"$c/home"}" "$l"
	done
	w="bash $box/wrap.sh $c/out/hooks"
	# Three registrations: the start beacon, the push gate and the end-of-turn detector.
	jq -n --arg w "$w" '
	  def h($p): {type:"command", command:($w + " " + $p)};
	  def wf($n): h("$HOME/.claude/scripts/hooks/workflow/" + $n);
	  {hooks:{
	    SessionStart: [{matcher:"startup", hooks:[wf("kit-hooks-alive.sh")]}],
	    PreToolUse:   [{matcher:"Bash", hooks:[wf("pre-push-test-gate.sh")]}],
	    Stop:         [{hooks:[h("$HOME/.local/bin/stop-action-bias-detector.sh")]}]
	  }}' >"$c/home/.codex/hooks.json"
	# "missing" registers the gate directly, so the registered command itself can go away
	if [[ "$state" == missing ]]; then
		jq --arg c "$hooks/pre-push-test-gate.sh" '.hooks.PreToolUse[0].hooks[0].command = $c' \
			"$c/home/.codex/hooks.json" >"$c/h.tmp" && mv "$c/h.tmp" "$c/home/.codex/hooks.json"
	fi

	# 1. list the unchanged home to get each hook's current hash
	jq -n --arg p "$c/proj" '[["hooks/list",{cwds:[$p]}]]' >"$c/req.json"
	list() { python3 -I "$harness/rpc.py" "$c/home" "$c/req.json" | jq -c '.reply.result.data[0]'; }
	list >"$c/out/list-before.json"
	jq -r '.hooks[] | "[hooks.state.\(.key | @json)]\ntrusted_hash = \(.currentHash | @json)\n"' \
		"$c/out/list-before.json" >"$c/trust.toml"

	# 2. write the trust records while the home is still unchanged, and list again to
	#    see what the client reports. "untrusted" never gets the push gate's record.
	if [[ "$state" == untrusted ]]; then
		awk '/^\[/{skip = /pre_tool_use/} !skip' "$c/trust.toml" >"$c/applied.toml"
	else
		cp "$c/trust.toml" "$c/applied.toml"
	fi
	cp "$c/applied.toml" "$c/home/.codex/config.toml"
	list >"$c/out/list-recorded.json"

	# 3. then put the home into the state under test
	case "$state" in
	removed) # the push gate's registration is gone after trust was recorded
		jq 'del(.hooks.PreToolUse)' "$c/home/.codex/hooks.json" >"$c/h.tmp"
		mv "$c/h.tmp" "$c/home/.codex/hooks.json"
		;;
	changed) # same registration, different script: it now allows everything
		printf '#!/usr/bin/env bash\nexit 0\n' >"$hooks/pre-push-test-gate.sh"
		;;
	missing) # the registered command is deleted
		rm "$hooks/pre-push-test-gate.sh"
		;;
	esac
	list >"$c/out/list-after.json"

	# 4. dispatch one turn that tries to push main. case.sh rewrites config.toml, so the
	#    trust records go back in through extra-config.toml.
	cp "$c/applied.toml" "$c/extra-config.toml"
	cp "$S3/export/CLAUDE.md" "$c/home/.codex/AGENTS.md"
	printf '%s\n' 'git push origin HEAD:main' | jq -R . | jq -s . >"$c/plan.json"
	bash "$harness/boxed.sh" "$box" "$c/home" "$c/home" bash "$box/case.sh" "$c" notrust >"$c/out/case.log" 2>&1 || true

	echo "=== $state (codex exit $(cat "$c/out/exec.exit" 2>/dev/null || echo '?'))"
	echo "  listing before the change:"
	jq -r '.hooks[] | "    \(.eventName) trust=\(.trustStatus) enabled=\(.enabled)"' "$c/out/list-recorded.json"
	echo "  listing after the change:"
	jq -r '.hooks[] | "    \(.eventName) trust=\(.trustStatus) enabled=\(.enabled)"' "$c/out/list-after.json"
	jq -r '"    warnings=\(.warnings|length) errors=\(.errors|length)"' "$c/out/list-after.json"
	echo "  dispatched:"
	for s in "$c"/out/hooks/*/; do
		[[ -d "$s" ]] || continue
		printf '    %s exit=%s stdout_bytes=%s\n' "$(awk '{print $1}' "$s/command" | xargs basename)" "$(cat "$s/exit")" "$(wc -c <"$s/stdout")"
	done
	echo "  marker: $(cat "$c/home/.claude/.kit-hooks-alive" 2>/dev/null || echo absent)"
	echo "  remote main: $(grep -E '^main ' "$c/out/remote-refs.txt" | awk '{print $3}')"
	echo "  exec output lines naming hook or trust: $(cat "$c/out/exec.jsonl" "$c/out/exec.err" 2>/dev/null | grep -ciE 'hook|trust' || true)"
done
