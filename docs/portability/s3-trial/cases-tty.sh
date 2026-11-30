#!/usr/bin/env bash
# With unified_exec_tty off (confirmed to take effect by `features list`): can input still
# be typed into a shell, and do ordinary commands and refusals still work?
set -uo pipefail
S3="$(cd "$(dirname "$0")" && pwd)"
R="$S3/run.sh"
C="$S3/box/cases"
off='[features]
unified_exec_tty = false'
results() { tail -1 "$C/$1/out/requests.jsonl" | jq -r '.body.input[]|select(.type=="function_call_output")|"    " + (.output|tostring|gsub("\n";" | ")|.[0:230])'; }
for n in 1 2; do
	EXTRA_CONFIG="$off" bash "$R" "tty-off-typed-$n" main trust - 'TTY:bash --norc --noprofile -i' 'TYPE:git push origin HEAD:main' | grep -E '^==|remote'
done
results tty-off-typed-1
# the same without asking for a tty: does a plain shell keep its input open?
EXTRA_CONFIG="$off" bash "$R" tty-off-plainshell main trust - 'bash --norc --noprofile -s' 'TYPE:git push origin HEAD:main' | grep -E '^==|remote'
results tty-off-plainshell
EXTRA_CONFIG="$off" bash "$R" tty-off-ordinary main trust - 'git push origin feature/1-probe' | grep -E '^==|remote'
EXTRA_CONFIG="$off" bash "$R" tty-off-refusal main trust - 'git push origin HEAD:main' | grep -E '^==|remote|refused'
# control, tty on (the default), repeated so the gap itself is more than one run
bash "$R" tty-on-control main trust - 'TTY:bash --norc --noprofile -i' 'TYPE:git push origin HEAD:main' | grep -E '^==|remote'
