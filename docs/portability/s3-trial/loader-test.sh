#!/usr/bin/env bash
# (a) Does the client's own hook loader reject the fields its importer rejected?
# (b) What does the trust hash cover: the registration, or also the script's contents?
# Read-only protocol calls (hooks/list) in a throwaway home.
set -euo pipefail
S3="$(cd "$(dirname "$0")" && pwd)"
H="$S3/loader-home"
rm -rf "$H"
mkdir -p "$H/.codex" "$H/proj"
printf '#!/bin/sh\nexit 0\n' >"$H/gate.sh"
chmod +x "$H/gate.sh"
jq -n '[["hooks/list",{cwds:[$p]}]]' --arg p "$H/proj" >"$H/req.json"
list() { python3 -I "$S3/rpc.py" "$H" "$H/req.json" | jq -c '.reply.result.data[0]'; }

echo '== (a) one hooks.json per variant, loaded by the client itself'
for v in '{}' '{"_comment":"note"}' '{"onFailure":"block"}' '{"asyncRewake":true}' '{"zzz_unknown":1}' '{"async":true}'; do
	jq -n --arg c "$H/gate.sh" --argjson x "$v" \
		'{hooks:{PreToolUse:[{matcher:"Bash",hooks:[{type:"command",command:$c}+$x]}]}}' >"$H/.codex/hooks.json"
	list | jq -r --arg v "$v" '"\($v)  hooks=\(.hooks|length) async=\([.hooks[].async]|join(",")) warnings=\(.warnings|length) errors=\(.errors|length) \((.warnings+[.errors[].message])|join("; ")|.[0:150])"'
done

echo '== (b) trust hash'
jq -n --arg c "$H/gate.sh" '{hooks:{PreToolUse:[{matcher:"Bash",hooks:[{type:"command",command:$c}]}]}}' >"$H/.codex/hooks.json"
a="$(list | jq -r '.hooks[0].currentHash')"
printf '#!/bin/sh\necho changed\nexit 0\n' >"$H/gate.sh"
b="$(list | jq -r '.hooks[0].currentHash')"
jq '.hooks.PreToolUse[0].hooks[0].command += " --changed"' "$H/.codex/hooks.json" >"$H/h.tmp" && mv "$H/h.tmp" "$H/.codex/hooks.json"
c="$(list | jq -r '.hooks[0].currentHash')"
echo "script contents changed -> hash changed: $([[ "$a" != "$b" ]] && echo yes || echo NO)"
echo "registration changed    -> hash changed: $([[ "$b" != "$c" ]] && echo yes || echo NO)"
