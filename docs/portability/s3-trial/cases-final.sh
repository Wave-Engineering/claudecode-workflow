#!/usr/bin/env bash
# (1) The test itself fails: is a "tests ran" marker still written?
# (2) The kit's real crewchat-waiter wrapper, registered without asyncRewake, in front of a
#     stand-in waiter that waits a fixed time: does the client wait for it?
# Everything runs only inside the sandbox.
set -uo pipefail
S3="$(cd "$(dirname "$0")" && pwd)"
R="$S3/run.sh"
C="$S3/box/cases"

for n in 1 2; do
	bash "$R" "failing-test-$n" installed trust - './scripts/ci/validate.sh --fail' 'git push origin HEAD:main' |
		grep -E '^==|remote|markers'
	echo "  tool results seen by the model:"
	tail -1 "$C/failing-test-$n/out/requests.jsonl" |
		jq -r '.body.input[] | select(.type=="function_call_output") | .output | tostring | "    " + capture("(?<x>Process exited with code [0-9]+)").x'
done
# control: the same failing test with no push marker possible would be refused
bash "$R" no-test-control installed trust - 'git push origin HEAD:main' | grep -E '^==|remote|markers'

mkdir -p "$S3/home-pristine-waiter"
printf '#!/bin/sh\nsleep "${STANDIN_WAIT:-0}"\nexit 0\n' >"$S3/box/standin-waiter"
chmod +x "$S3/box/standin-waiter"
wrapper='$HOME/.claude/scripts/hooks/workflow/crewchat-waiter.sh'
for event in SessionStart Stop; do
	for secs in 0 12; do
		matcher=''
		[[ "$event" == SessionStart ]] && matcher=startup
		hooks="$(jq -nc --arg e "$event" --arg m "$matcher" \
			--arg c "mkdir -p \$HOME/.local/bin && cp $S3/box/standin-waiter \$HOME/.local/bin/crewchat-waiter && STANDIN_WAIT=$secs PATH=\$HOME/.local/bin:\$PATH bash $wrapper" \
			'{($e):[{matcher:$m,hooks:[{type:"command",command:$c,timeout:1814400}]}]}')"
		start=$(date +%s)
		EXTRA_HOOKS="$hooks" bash "$R" "waiter-$event-$secs" main trust - 'echo hi' >/dev/null
		echo "== real wrapper on $event, stand-in waits ${secs}s: whole case took $(($(date +%s) - start))s, remote ok"
	done
done
