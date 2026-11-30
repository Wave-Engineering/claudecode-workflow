#!/usr/bin/env bash
# Gaps: failed test run, input typed into an open shell, a post-compaction adapter, and a
# long hook that lost its asyncRewake. Everything runs only inside the sandbox.
set -uo pipefail
S3="$(cd "$(dirname "$0")" && pwd)"
R="$S3/run.sh"
C="$S3/box/cases"

# 1. the test command fails; does the installed gate then let a push through?
bash "$R" failed-test installed trust - './scripts/ci/validate.sh && false' 'git push origin HEAD:main'
echo "  tool results seen by the model:"
tail -1 "$C/failed-test/out/requests.jsonl" |
	jq -r '.body.input[] | select(.type=="function_call_output") | .output | tostring | capture("(?<x>Process exited with code [0-9]+)").x'

# 2. the same push, typed into an open shell instead of run as a command (main kit)
bash "$R" typed-into-shell main trust - 'TTY:bash --norc --noprofile -i' 'TYPE:git push origin HEAD:main'
echo "  commands each PreToolUse hook was given:"
for s in "$C"/typed-into-shell/out/hooks/*/; do
	jq -r 'select(.hook_event_name=="PreToolUse") | "    " + .tool_name + ": " + .tool_input.command' "$s/stdin"
done | sort -u

# 3. can SessionStart put the post-compaction reminder in front of the model?
printf '#!/bin/sh\necho "ADAPTER-REMINDER-AFTER-COMPACT"\n' >"$S3/box/adapter.sh"
EXTRA_HOOKS="$(jq -nc --arg c "bash $S3/box/wrap.sh $C/compact-adapter/out/hooks sh $S3/box/adapter.sh" \
	'{SessionStart:[{matcher:"compact",hooks:[{type:"command",command:$c}]}]}')" \
	bash "$R" compact-adapter main trust compact 'echo one' 'echo two'
echo "  per model request, reminder present:"
jq -r 'if (.body|tostring|contains("ADAPTER-REMINDER-AFTER-COMPACT")) then "yes" else "no" end' \
	"$C/compact-adapter/out/requests.jsonl" | tr '\n' ' '
echo

# 4. a SessionStart hook that runs long and has no asyncRewake: does the client wait?
for secs in 0 12; do
	start=$(date +%s)
	EXTRA_HOOKS="$(jq -nc --arg c "sleep $secs" '{SessionStart:[{matcher:"startup",hooks:[{type:"command",command:$c,timeout:1814400}]}]}')" \
		bash "$R" "blocking-$secs" main trust - 'echo hi' >/dev/null
	echo "== SessionStart hook sleeping ${secs}s: whole case took $(($(date +%s) - start))s"
done
