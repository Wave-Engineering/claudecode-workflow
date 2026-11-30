#!/usr/bin/env bash
# shellcheck source-path=SCRIPTDIR
# ac-create-gate.sh — PreToolUse hook: no AC or DoD line that waits for anything after the
# item closes, checked when the item is CREATED or EDITED (#1492; BJ, 2026-11-30, bj:needs#399).
#
# The rule (BJ, 2026-11-16; docs/ac-checkable-before-close.md) was instructed in ten skills and
# graded at /precheck and /mmr. An item made straight through `gh`, `glab` or the sdlc
# `work_item` tool was never read. This hook reads it on the way in, with the same lint
# (precheck-ac-gate.sh lint, pattern ids P1-P11), so a skill is no longer the only door.
#
# TWO STAGES, as BJ approved:
#   * BLOCK on the sdlc MCP tools that write a body: work_item (create), work_item_update
#     (body, and body_section rebuilt under its heading) and pr_create. Lint exit 2 returns
#     {"decision":"block","reason":…} naming the lines and the override.
#   * WARN on the CLI: `gh`/`glab` issue|pr|mr create|edit|update. The agent is told in its
#     context, and the call goes ahead. AC_CREATE_GATE_BASH=block makes it a block, once the
#     false-positive rate is known.
#
# WHAT THE CLI CHECK READS. The command text itself (so an inline `--body` and a heredoc body
# are seen, with no shell parsing of quotes), plus any file named by --body-file, -F or
# --description-file that exists. The lint reads only checkboxes and list items under an AC
# or DoD heading, so a command's other words are not graded. A guard rail for the spellings
# agents write, not a parser of every argv gh and glab accept: a body built by a script, read
# from stdin or sent through `gh api` goes past it. The backstops stay: /precheck Job E and
# /mmr 6.5 grade the PR/MR body and the issues it closes.
#
# ESCAPES. A line that is checkable before the merge but trips the lint ends with
# `<!-- ac-gate: pre-merge -->` (the lint's own marker; /precheck lists each at the merge).
# AC_CREATE_GATE_DISABLED=1 turns the hook off.
#
# FAILS OPEN, VISIBLY. A lint script that cannot be found or exits with anything but 0 or 2
# lets the call through with a warning in the agent's context. A broken checker must not stop
# all issue creation, and it must not look like a pass.
#
# Must stay bash-3.2-safe.
set -uo pipefail

if [[ "${AC_CREATE_GATE_DISABLED:-0}" == "1" ]]; then
	exit 0
fi

INPUT=$(cat 2>/dev/null || true)
TOOL=$(printf '%s' "$INPUT" | jq -r '.tool_name // empty' 2>/dev/null || true)
CWD=$(printf '%s' "$INPUT" | jq -r '.cwd // empty' 2>/dev/null || true)

emit_warn() {
	jq -cn --arg m "$1" '{systemMessage: $m, hookSpecificOutput: {hookEventName: "PreToolUse", additionalContext: $m}}'
	exit 0
}

BODY=""
MODE=block
case "$TOOL" in
mcp__*sdlc*__work_item | mcp__*sdlc*__pr_create)
	BODY=$(printf '%s' "$INPUT" | jq -r '.tool_input.body // empty' 2>/dev/null || true)
	;;
mcp__*sdlc*__work_item_update)
	BODY=$(printf '%s' "$INPUT" | jq -r '
		.tool_input.patch as $p
		| [($p.body // empty),
		   (if $p.body_section then "## " + $p.body_section.heading + "\n" + $p.body_section.content else empty end)]
		| join("\n")' 2>/dev/null || true)
	;;
Bash)
	MODE="${AC_CREATE_GATE_BASH:-warn}"
	COMMAND=$(printf '%s' "$INPUT" | jq -r '.tool_input.command // empty' 2>/dev/null || true)
	[[ -n "$COMMAND" ]] || exit 0
	case "$COMMAND" in
	*gh* | *glab*) ;;
	*) exit 0 ;;
	esac
	# gh|glab, flags allowed before the noun, the verb straight after it.
	_re='(^|[^[:alnum:]_.-])(gh|glab)[[:space:]]([^;&|]*[[:space:]])?(issue|pr|mr)[[:space:]]+(create|edit|update)([[:space:]]|$)'
	[[ "$COMMAND" =~ $_re ]] || exit 0
	BODY="$COMMAND"
	# Add the body files the command names, when they exist now.
	while IFS= read -r f; do
		f="${f#*[= ]}"
		f="${f#"${f%%[![:space:]]*}"}"
		f="${f%[\"\']}"
		f="${f#[\"\']}"
		[[ -n "$f" && "$f" != "-" ]] || continue
		case "$f" in
		"~"/*) f="$HOME/${f#\~/}" ;;
		/*) ;;
		*) f="${CWD:-.}/$f" ;;
		esac
		if [[ -f "$f" ]]; then
			BODY="$BODY"$'\n'"$(cat "$f" 2>/dev/null || true)"
		fi
	done < <(printf '%s' "$COMMAND" | grep -oE '(--body-file|--description-file|-F)[= ]+[^[:space:];&|]+' || true)
	;;
*) exit 0 ;;
esac

[[ -n "$BODY" ]] || exit 0

# The lint that ships beside this hook comes first: it is the version this hook was written
# against, and an older one on PATH knows fewer patterns (it read a post-close line as a
# pass). PATH covers an install, where the script is placed in ~/.local/bin.
LINT=""
for cand in \
	"$(cd "$(dirname "${BASH_SOURCE[0]}")" 2>/dev/null && pwd)/../../precheck-ac-gate.sh" \
	"$(command -v precheck-ac-gate.sh 2>/dev/null)" \
	"$HOME/.claude/scripts/precheck-ac-gate.sh"; do
	if [[ -n "$cand" && -x "$cand" ]]; then
		LINT="$cand"
		break
	fi
done
if [[ -z "$LINT" ]]; then
	emit_warn "ac-create-gate: precheck-ac-gate.sh not found, so this body was NOT checked for acceptance criteria that wait for after the item closes (docs/ac-checkable-before-close.md). Check it by hand."
fi

TMP=$(mktemp "${TMPDIR:-/tmp}/ac-create-gate.XXXXXX") || emit_warn "ac-create-gate: could not make a temp file, so this body was NOT checked."
trap 'rm -f "$TMP"' EXIT
printf '%s\n' "$BODY" >"$TMP"

OUT=$("$LINT" lint "$TMP" 2>&1)
RC=$?
OUT=${OUT//"$TMP"/<the body>}

case "$RC" in
0) exit 0 ;;
2)
	MSG="This body has an acceptance or definition-of-done line that cannot be checked until after the item closes (BJ's rule, docs/ac-checkable-before-close.md). Rewrite it as something checkable on the PR/MR head before the merge, or move the real wait to a release runbook or a follow-up item. A line that is checkable but trips the check ends with <!-- ac-gate: pre-merge -->.
${OUT}"
	if [[ "$MODE" == "block" ]]; then
		jq -cn --arg r "$MSG" '{decision: "block", reason: $r}'
		exit 0
	fi
	emit_warn "ac-create-gate (warning only for gh/glab, set AC_CREATE_GATE_BASH=block to enforce): ${MSG}"
	;;
*)
	emit_warn "ac-create-gate: the lint exited ${RC}, so this body was NOT checked: ${OUT}"
	;;
esac
