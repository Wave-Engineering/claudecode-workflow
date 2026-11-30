#!/usr/bin/env bash
# Which extra field in a hook entry makes Codex's import leave it out?
# One synthetic settings.json, one hook per variant, each with a distinct command name.
# Usage: field-test.sh <scratch_dir_under_tmp>
set -euo pipefail
S3="$(cd "$(dirname "$0")" && pwd)"
H="$1"
[[ "$H" == /tmp/* ]] || {
	echo "refusing: scratch dir must be under /tmp" >&2
	exit 1
}
mkdir -p "$H/.claude" "$H/hooks"

variant() { # name, extra-json-object
	printf '#!/bin/sh\nexit 0\n' >"$H/hooks/$1.sh"
	chmod +x "$H/hooks/$1.sh"
	jq -n --arg c "$H/hooks/$1.sh" --argjson extra "$2" '{type:"command",command:$c} + $extra'
}

{
	variant v-plain '{}'
	variant v-comment '{"_comment":"a note for human readers"}'
	variant v-timeout '{"timeout":10}'
	variant v-statusmessage '{"statusMessage":"checking"}'
	variant v-async-false '{"async":false}'
	variant v-async-true '{"async":true}'
	variant v-asyncrewake '{"asyncRewake":true}'
	variant v-onfailure '{"onFailure":"block"}'
	variant v-unknown '{"zzz_unknown":1}'
	variant v-plain-last '{}'
} | jq -s '{hooks:{PreToolUse:[{matcher:"Bash",hooks:.}]}}' >"$H/.claude/settings.json"

jq -n '[["externalAgentConfig/detect",{includeHome:true}]]' >"$H/req-detect.json"
python3 -I "$S3/rpc.py" "$H" "$H/req-detect.json" >"$H/detect.jsonl"
jq -s '[["externalAgentConfig/import",{migrationItems:[.[0].reply.result.items[]|select(.itemType=="HOOKS")]}]]' \
	"$H/detect.jsonl" >"$H/req-import.json"
python3 -I "$S3/rpc.py" "$H" "$H/req-import.json" externalAgentConfig/import/completed >"$H/import.jsonl"

echo "completion: $(jq -c 'select(.notification)|.notification.params.itemTypeResults[]|{itemType,successes:(.successes|length),failures:(.failures|length)}' "$H/import.jsonl")"
for f in "$H"/hooks/*.sh; do
	n="$(basename "$f" .sh)"
	if grep -q "/$n\.sh" "$H/.codex/hooks.json" 2>/dev/null; then
		echo "carried  $n  $(jq -c --arg n "/$n.sh" '[.hooks[][].hooks[]|select(.command|endswith($n))|del(.command)][0]' "$H/.codex/hooks.json")"
	else
		echo "DROPPED  $n"
	fi
done
