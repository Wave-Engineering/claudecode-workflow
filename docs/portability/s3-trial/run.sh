#!/usr/bin/env bash
# Build a throwaway home for one case, run it in the sandbox, and print what happened.
# Usage: run.sh <name> <kit: main|installed> <trust|notrust> <compact|-> <command>...
# kit=installed overlays this host's installed push gate and git-detect (read-only copy).
set -euo pipefail
S3="$(cd "$(dirname "$0")" && pwd)"
name="$1" kit="$2" trust="$3" compact="$4"
shift 4
box="$S3/box"
c="$box/cases/$name"
[[ "$c" == /tmp/* ]] || exit 1
rm -rf "$c"
mkdir -p "$c/home/.codex" "$c/out"
# the kit as ./install lays it down, from the exported commit
cp -a "$S3/home-pristine/." "$c/home/"
hooks="$c/home/.claude/scripts/hooks/workflow"
if [[ "$kit" == installed ]]; then
	cp "$HOME/.claude/scripts/hooks/workflow/pre-push-test-gate.sh" "$HOME/.claude/scripts/hooks/workflow/git-detect.sh" "$hooks/"
fi
# links in ~/.local/bin point at the pristine home; re-point them at this case's home
for l in "$c/home/.local/bin/"*; do
	[[ -L "$l" ]] || continue
	t="$(readlink "$l")"
	ln -sfn "${t/"$S3/home-pristine"/"$c/home"}" "$l"
done
# The four hooks S1 lists, plus the sentinel that records a test run. Entries carry only
# the fields both clients know; each runs through the recording wrapper.
w="bash $box/wrap.sh $c/out/hooks"
jq -n --arg w "$w" '
  def h($p): {type:"command", command:($w + " " + $p)};
  def wf($n): h("$HOME/.claude/scripts/hooks/workflow/" + $n);
  {hooks:{
    PreToolUse:  [{matcher:"Bash", hooks:[wf("pre-push-test-gate.sh"), wf("pr-ready-gate.sh")]}],
    PostToolUse: [{matcher:"Bash", hooks:[wf("post-tool-test-sentinel.sh")]}],
    PostCompact: [{matcher:"*",    hooks:[wf("post-compact-reread.sh")]}],
    Stop:        [{hooks:[h("$HOME/.local/bin/stop-action-bias-detector.sh")]}]
  }}' >"$c/home/.codex/hooks.json"
cp "$S3/export/CLAUDE.md" "$c/home/.codex/AGENTS.md"
# optional: put the rules at project level instead of user level
if [[ -n "${PROJECT_DOC:-}" ]]; then
	rm "$c/home/.codex/AGENTS.md"
	cp "$PROJECT_DOC" "$c/project-agents.md"
fi
# optional: a skill directory a case puts where the client looks for user skills
if [[ -n "${EXTRA_SKILLS:-}" ]]; then
	mkdir -p "$c/home/.agents"
	cp -a "$EXTRA_SKILLS" "$c/home/.agents/skills"
fi
# optional probe hooks added by a case: an object of event -> [groups]
if [[ -n "${EXTRA_HOOKS:-}" ]]; then
	jq --argjson x "$EXTRA_HOOKS" 'reduce ($x | to_entries[]) as $e (.; .hooks[$e.key] += $e.value)' \
		"$c/home/.codex/hooks.json" >"$c/hooks.tmp" && mv "$c/hooks.tmp" "$c/home/.codex/hooks.json"
fi
printf '%s\n' "$@" | jq -R . | jq -s . >"$c/plan.json"
[[ -n "${EXTRA_CONFIG:-}" ]] && printf '%s\n' "$EXTRA_CONFIG" >"$c/extra-config.toml"
extra=()
[[ "$compact" == compact ]] && extra=(compact)
bash "$S3/boxed.sh" "$box" "$c/home" "$c/home" bash "$box/case.sh" "$c" "$trust" "${extra[@]}" >"$c/out/case.log" 2>&1 || true

echo "== $name  kit=$kit $trust  codex_exit=$(cat "$c/out/exec.exit" 2>/dev/null || echo '?')  model_requests=$(wc -l <"$c/out/requests.jsonl" 2>/dev/null || echo 0)"
for s in "$c"/out/hooks/*/; do
	[[ -d "$s" ]] || continue
	printf '  hook %-30s exit=%s event=%s' "$(awk '{print $1}' "$s/command" | xargs basename)" "$(cat "$s/exit")" "$(jq -r '.hook_event_name // "?"' "$s/stdin" 2>/dev/null)"
	msg="$(cat "$s/stdout" "$s/stderr" | tr '\n' ' ' | cut -c1-170)"
	[[ -n "$msg" ]] && printf ' | %s' "$msg"
	echo
done
[[ -d "$c/out/hooks" ]] || echo '  (no hook ran)'
echo "  remote: $(tr '\n' ';' <"$c/out/remote-refs.txt" 2>/dev/null)"
[[ -s "$c/out/gh-calls.txt" ]] && echo "  gh stub calls: $(tr '\n' ';' <"$c/out/gh-calls.txt")"
[[ -s "$c/out/markers.txt" ]] && echo "  test markers: $(wc -l <"$c/out/markers.txt")"
true
