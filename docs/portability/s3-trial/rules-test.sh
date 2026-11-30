#!/usr/bin/env bash
# Rules at PROJECT level: does the whole file reach the model, at its real size and when
# it is larger? A marker is appended as the last line.
set -uo pipefail
S3="$(cd "$(dirname "$0")" && pwd)"
R="$S3/run.sh"
d="$S3/rules"
mkdir -p "$d"
{
	cat "$S3/export/CLAUDE.md"
	echo 'LAST-LINE-MARKER-7f3a'
} >"$d/real.md"
{
	cat "$S3/export/CLAUDE.md"
	python3 -c 'print("\n".join("filler line %04d ........................................" % i for i in range(250)))'
	echo 'LAST-LINE-MARKER-7f3a'
} >"$d/padded.md"
for n in real padded; do
	PROJECT_DOC="$d/$n.md" bash "$R" "rules-$n" main trust - 'echo hi' >/dev/null
	c="$S3/box/cases/rules-$n/out"
	first="$(head -1 "$c/requests.jsonl")"
	first_line=no last_line=no
	grep -q 'Project Instructions for Claude Code' <<<"$first" && first_line=yes
	grep -q 'LAST-LINE-MARKER-7f3a' <<<"$first" && last_line=yes
	echo "== project AGENTS.md ($(wc -c <"$d/$n.md") bytes): first line sent=$first_line last line sent=$last_line"
	echo "  lines of client output mentioning truncation: $(cat "$c/exec.jsonl" "$c/exec.err" | grep -ciE 'truncat|too large|exceed')"
done
