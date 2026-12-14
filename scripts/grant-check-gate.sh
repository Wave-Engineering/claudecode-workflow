#!/usr/bin/env bash
# grant-check-gate.sh — the mechanical gate behind CLAUDE.md's "Exception: Factory Grant Check"
# (#1508). Decides whether /precheck may skip its human STOP for one PR/MR, by running the
# project's factory `grant check` and verifying its answer.
#
# WHY A SCRIPT AND NOT PROSE. Like autochain-gate.sh, this lifts the one human STOP /precheck has, so
# it must be a check /precheck runs and reads, never a rule an agent weighs. The kit only RUNS the
# check and VERIFIES what it printed. The grant itself (the project's standing grant, the feature's
# dispatch record, the approver's account) lives in the factory tooling, which also casts the
# approval on the PR/MR and reads it back before it prints anything.
#
# FAIL CLOSED. `check` answers "granted" in exactly one case: the project declares the factory grant
# check on its base branch, the command exits 0, and its stdout is exactly one line
#   granted pr=<N> head=<sha> grant=<id>
# with <N> and <sha> equal to the PR/MR and head being merged. Everything else is "not-granted", which
# leaves /precheck's human STOP where it always was: no declaration, a declaration naming any other
# program, the command missing, a non-zero exit, a timeout, extra or malformed output, an answer for a
# different PR or head. The cost of a spurious STOP is a wait; the cost of a spurious approval is an
# unreviewed merge.
#
# THE DECLARATION IS READ FROM THE BASE BRANCH, NEVER THE WORKING TREE. An agent can edit a file in
# its own checkout, so a declaration read there would let any agent declare its own grant. Only a
# change merged to the base branch can add one, and a merge is the human-reviewed act this exception
# does not touch. It is read from `origin/<base>` as the clone has it (no fetch here). A stale ref
# can lack a declaration that was added, or still carry one that was removed; the caller fetches
# `<base>` first (/precheck Step 5 does), and the grant check re-reads the standing grant itself.
# The command must open the field: prose before the code span is not a declaration.
#
# THE DECLARED COMMAND MUST BE EXACTLY `oaw-factory grant check`. The declaration is a field in a
# project file, so it must not be able to name an arbitrary program for this gate to execute.
#
# THE ARGUMENTS ARE FIXED. The command gets exactly `--repo <slug> --pr <N> --head <sha> --agent <name>`,
# no stdin, a timeout, and never `--dry-run` (which by design never grants) or `--approve`. Every value
# is validated before it reaches the command. <name> is the merging agent's own Dev-Name (#1511).
#
# RUN IT LAST. `grant check` casts the approver's approval as a side effect. /precheck must run this
# only after the mechanical pass is established (the checklist, the AC gate, CI, the dependency scan,
# the review), so an approval is never cast on a PR/MR whose precheck is not clean.
#
# Usage:
#   grant-check-gate.sh check <repo_root> <slug> <pr> <head> <base> <agent>
#
# <agent> is the merging agent's own Dev-Name, from the session's `.claude/agent-identity.json`
# (/precheck resolves it). The factory tool checks the merger against the dispatch record and cannot
# find the session's identity itself, so the gate passes it. It is self-declared, like every kit
# identity check: this changes what the gate hands the tool, not what it trusts (#1511).
#
# Exit codes:
#   0 granted (stdout: the one line `granted pr=<N> head=<sha> grant=<id>`)
#   1 not granted (stdout: `not-granted <reason>`)
#   2 usage or bad arguments (nothing was run)

set -uo pipefail

DECLARED_CMD="oaw-factory grant check"
TIMEOUT_DEFAULT=120

usage() {
	sed -n '/^# Usage:/,/^# Exit codes:/p' "$0" | sed '$d; s/^# \{0,1\}//' >&2
	exit 2
}

bad_args() {
	echo "grant-check-gate: $*" >&2
	exit 2
}

not_granted() {
	echo "not-granted $*"
	exit 1
}

[[ "${1:-}" == check && $# -eq 7 ]] || usage
root="$2" slug="$3" pr="$4" head="$5" base="$6" agent="$7"

[[ -d "$root" ]] || bad_args "not a directory: $root"
[[ "$slug" =~ ^[A-Za-z0-9._-]+(/[A-Za-z0-9._-]+)+$ ]] || bad_args "bad repository slug: $slug"
[[ "$pr" =~ ^[1-9][0-9]*$ ]] || bad_args "bad PR/MR number: $pr"
[[ "$head" =~ ^[0-9a-f]{40}$ ]] || bad_args "bad head sha (want 40 lowercase hex): $head"
[[ "$base" =~ ^[A-Za-z0-9._/-]+$ && "$base" != -* && "$base" != *..* ]] || bad_args "bad base branch: $base"
[[ "$agent" =~ ^[A-Za-z0-9][A-Za-z0-9._-]*$ ]] || bad_args "bad agent Dev-Name: $agent"

# The timeout is an integer in [1, 600]; anything else falls back to the default, so an environment
# value can never remove the bound.
timeout_sec="$TIMEOUT_DEFAULT"
if [[ "${GRANT_CHECK_TIMEOUT_SEC:-}" =~ ^[1-9][0-9]{0,2}$ ]] && ((GRANT_CHECK_TIMEOUT_SEC <= 600)); then
	timeout_sec="$GRANT_CHECK_TIMEOUT_SEC"
fi

# 1. The declaration, from the base branch.
cfg="$(git -C "$root" show "origin/$base:.claude-project.md" 2>/dev/null)" ||
	not_granted "cannot read .claude-project.md at origin/$base, so no grant check is declared"
field="$(printf '%s\n' "$cfg" | sed -n 's/^[[:space:]]*[-*][[:space:]]*\*\*Grant check:\*\*[[:space:]]*//p' | head -n 1)"
[[ -n "$field" ]] || not_granted "no Grant check is declared in .claude-project.md at origin/$base"
# shellcheck disable=SC2016  # the backticks are literal markdown, not expansions
declared="$(sed -n 's/^`\([^`]*\)`.*/\1/p' <<<"$field")"
[[ "$declared" == "$DECLARED_CMD" ]] ||
	not_granted "the declared Grant check is not exactly \`$DECLARED_CMD\`"

# 2. The command.
command -v oaw-factory >/dev/null 2>&1 || not_granted "oaw-factory is not on PATH"

errf="$(mktemp)" || not_granted "cannot create a temp file"
trap 'rm -f "$errf"' EXIT
out="$(cd "$root" && timeout "$timeout_sec" oaw-factory grant check --repo "$slug" --pr "$pr" --head "$head" --agent "$agent" </dev/null 2>"$errf")"
rc=$?
why="$(tr '\n\r' '  ' <"$errf" | cut -c1-300)"
if [[ "$rc" -eq 124 ]]; then
	not_granted "oaw-factory grant check timed out after ${timeout_sec}s"
fi
if [[ "$rc" -ne 0 ]]; then
	not_granted "oaw-factory grant check exited $rc${why:+: $why}"
fi

# 3. Its answer: exactly one line, for this PR/MR and this head.
if [[ "$out" == *$'\n'* ]]; then
	not_granted "oaw-factory grant check printed more than one line"
fi
re='^granted pr=([0-9]+) head=([0-9a-f]{40}) grant=([A-Za-z0-9._:-]+)$'
if ! [[ "$out" =~ $re ]]; then
	not_granted "oaw-factory grant check exited 0 but did not print exactly one granted line: $(printf '%s' "$out" | tr -c '[:print:]' '?' | cut -c1-80)"
fi
[[ "${BASH_REMATCH[1]}" == "$pr" ]] ||
	not_granted "the grant is for PR/MR ${BASH_REMATCH[1]}, not $pr"
[[ "${BASH_REMATCH[2]}" == "$head" ]] ||
	not_granted "the grant is for head ${BASH_REMATCH[2]:0:8}, not ${head:0:8}"

echo "$out"
exit 0
