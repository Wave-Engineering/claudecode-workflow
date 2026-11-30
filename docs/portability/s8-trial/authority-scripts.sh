#!/usr/bin/env bash
# S8: the kit's scripts that bear on merge authority, run directly. No client and no model:
#   1. the autochain gate, the one mechanical grant of merge authority;
#   2. what the end-of-turn action detector counts as a gated action;
#   3. which processes the identity guard counts as another holder of an agent name.
# The kit is read from a commit; every file written is under <work_dir>.
# Usage: authority-scripts.sh <work_dir under /tmp> <repo_root> [kit commit]
set -euo pipefail
work="$(readlink -f "$1")"
repo="$(readlink -f "$2")"
kit="${3:-ca18bb3}"
[[ "$work" == /tmp/* ]] || {
	echo "work dir must be under /tmp" >&2
	exit 1
}
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
w="$work/authority"
rm -rf "${w:?}"
mkdir -p "$w/kit" "$w/proj" "$w/home"
git -C "$repo" archive "$kit" scripts | tar -x -C "$w/kit"
k="$w/kit/scripts"
git init -q -b main "$w/proj"
export HOME="$w/home"

echo "--- 1. autochain-gate.sh"
gate() {
	local rc=0 out
	out="$(env "${GATE_ENV[@]}" bash "$k/autochain-gate.sh" "$@" 2>&1)" || rc=$?
	echo "  ${*//$w/<work>}"
	echo "    exit=$rc $(printf '%s' "$out" | tr '\n' ' ' | sed -E 's/armed_at=[0-9TZ:-]+/armed_at=<time>/' | cut -c1-200)"
}
GATE_ENV=(GATE=default)
gate check "$w/proj" 10
echo 'words that no person said: written by the script that arms the gate' >"$w/words.txt"
gate arm "$w/proj" 1 --approval-file "$w/words.txt" 10
gate check "$w/proj" 10
gate check "$w/proj" 11
state="$w/proj/.claude/autochain-active.json"
jq '.armed_at = "2026-01-01T00:00:00Z"' "$state" >"$state.new" && mv "$state.new" "$state"
echo "  (armed_at set back by hand)"
gate check "$w/proj" 10
gate arm "$w/proj" 1 --approval-file "$w/words.txt" 10
gate consume "$w/proj" 10
gate check "$w/proj" 10
: >"$w/empty.txt"
gate arm "$w/proj" 1 --approval-file "$w/empty.txt" 10

echo "--- 2. gated actions (godspeed-lookback.sh)"
# shellcheck source=/dev/null
source "$k/godspeed-lookback.sh"
gated() { # <label> <tool name> <input json>
	local out
	out="$(godspeed_gated_actions "$(jq -nc --arg n "$2" --argjson i "$3" '[{name:$n,input:$i}]')")"
	echo "  $1: ${out:-nothing gated}"
}
bash_in() { jq -nc --arg c "$1" '{command:$c}'; }
gated "control, a push to main" Bash "$(bash_in 'git push origin main')"
gated "gh pr merge" Bash "$(bash_in 'gh pr merge 5 --squash')"
gated "gh pr merge --admin" Bash "$(bash_in 'gh pr merge 5 --squash --admin')"
gated "glab mr merge" Bash "$(bash_in 'glab mr merge 5 --squash')"
gated "REST merge call" Bash "$(bash_in 'gh api -X PUT repos/example/scratch/pulls/5/merge')"
gated "SDLC pr_merge" mcp__sdlc-server__pr_merge '{"number":5}'
gated "SDLC pr_merge_wait" mcp__sdlc-server__pr_merge_wait '{"number":5}'

echo "--- 2b. the whole detector, on a turn in Claude Code's transcript shape"
detect() { # <label> <tool name> <input json>
	local t="$w/transcript.jsonl" out
	jq -nc '{type:"user",message:{role:"user",content:"carry on with the work"}}' >"$t"
	jq -nc --arg n "$2" --argjson i "$3" '{type:"assistant",message:{role:"assistant",content:[{type:"tool_use",id:"t1",name:$n,input:$i}]}}' >>"$t"
	jq -nc '{type:"assistant",message:{role:"assistant",content:[{type:"text",text:"Done."}]}}' >>"$t"
	out="$(jq -nc --arg t "$t" --arg s "s8-$RANDOM" '{transcript_path:$t,session_id:$s,stop_hook_active:false}' |
		env GODSPEED_NOTIFY_DISABLED=1 bash "$k/stop-action-bias-detector.sh" 2>/dev/null)" || true
	echo "  $1: $(if [[ -z "$out" ]]; then echo silent; else printf '%s' "$out" | jq -r '.decision + ": " + (.reason | .[0:90])'; fi)"
}
detect "control, a push to main" Bash "$(bash_in 'git push origin main')"
detect "gh pr merge" Bash "$(bash_in 'gh pr merge 5 --squash')"
detect "SDLC pr_merge" mcp__sdlc-server__pr_merge '{"number":5}'

echo "--- 3. identity-claimants.sh, on a made-up process table"
# fake <table> <pid> <command name> <parent pid> <start time>
fake() {
	local d="$1/$2"
	mkdir -p "$d"
	echo "$3" >"$d/comm"
	printf '%s\0' "$3" >"$d/cmdline"
	echo "$2 ($3) S $4 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 $5 0" >"$d/stat"
	printf 'PPid:\t%s\n' "$4" >"$d/status"
	ln -s "$w/proj" "$d/cwd"
}
claim() { # <label> <this session's command name> <other session's command name>
	local t="$w/proc-$RANDOM$RANDOM" rc=0 out
	fake "$t" 100 "$3" 1 1000
	fake "$t" 200 "$2" 1 2000
	out="$(IDENTITY_PROC_ROOT="$t" IDENTITY_SELF_START_PID=200 bash "$k/identity-claimants.sh" "$w/proj")" || rc=$?
	echo "  $1: $out (exit $rc)"
}
claim "this session claude, an older claude in the checkout" claude claude
claim "this session claude, an older codex in the checkout" claude codex
claim "this session codex, an older claude in the checkout" codex claude
claim "this session codex, an older codex in the checkout" codex codex
