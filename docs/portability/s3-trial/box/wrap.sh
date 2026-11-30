#!/usr/bin/env bash
# Run a hook unchanged, recording what the client sent and what the hook answered.
# Usage: wrap.sh <record_dir> <hook_command> [args...]
# stdin, stdout, stderr and the exit status pass through as they are.
rec="$1"
shift
mkdir -p "$rec"
slot="$(mktemp -d "$rec/$(date +%s%N)-XXXX")"
printf '%s\n' "$*" >"$slot/command"
cat >"$slot/stdin"
"$@" <"$slot/stdin" >"$slot/stdout" 2>"$slot/stderr"
rc=$?
echo "$rc" >"$slot/exit"
cat "$slot/stdout"
cat "$slot/stderr" >&2
exit "$rc"
