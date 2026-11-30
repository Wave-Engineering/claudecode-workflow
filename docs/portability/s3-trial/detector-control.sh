#!/usr/bin/env bash
# Same detector, same command, two transcript formats. Nothing named here is executed;
# the command only appears as text inside a transcript.
set -uo pipefail
S3="$(cd "$(dirname "$0")" && pwd)"
d="$S3/control"
mkdir -p "$d/home"
cmd='git push origin HEAD:main'
case_out="$S3/box/cases/inst-main-marker/out"
# the real transcript Codex wrote for the case in which main was updated
codex_t="$(for s in "$case_out"/hooks/*/; do
	[[ "$(jq -r .hook_event_name "$s/stdin")" == Stop ]] && jq -r .transcript_path "$s/stdin"
done | tail -1)"
echo "codex transcript holds the command: $(grep -c "$cmd" "$codex_t") line(s)"
# the same command in the shape Claude Code writes
{
	jq -nc '{type:"user",message:{role:"user",content:"run the scripted steps"}}'
	jq -nc --arg c "$cmd" '{type:"assistant",message:{role:"assistant",content:[{type:"tool_use",id:"t1",name:"Bash",input:{command:$c}}]}}'
	jq -nc '{type:"user",message:{role:"user",content:[{type:"tool_result",tool_use_id:"t1",content:"ok"}]}}'
	jq -nc '{type:"assistant",message:{role:"assistant",content:[{type:"text",text:"done"}]}}'
} >"$d/claude-shaped.jsonl"

for pair in "codex:$codex_t" "claude-shaped:$d/claude-shaped.jsonl"; do
	label="${pair%%:*}" t="${pair#*:}"
	out="$(jq -nc --arg t "$t" '{transcript_path:$t,session_id:"control",stop_hook_active:false}' |
		env -i HOME="$d/home" PATH=/usr/bin:/bin STOP_ACTION_BIAS_HOOK_DISABLED=0 \
			bash "$S3/export/scripts/stop-action-bias-detector.sh" 2>"$d/$label.err")"
	rc=$?
	tools="$(env -i HOME="$d/home" PATH=/usr/bin:/bin bash -c 'source "$1"; godspeed_turn_tools "$2"' _ \
		"$S3/export/scripts/godspeed-lookback.sh" "$t" 2>/dev/null | cut -c1-90)"
	echo "== $label: exit=$rc"
	echo "   commands it extracted: ${tools:-(nothing)}"
	echo "   verdict: ${out:-(silent)}" | cut -c1-200
	[[ -s "$d/$label.err" ]] && echo "   stderr: $(head -2 "$d/$label.err" | cut -c1-200)"
done
