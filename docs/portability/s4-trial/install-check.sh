#!/usr/bin/env bash
# What ./install --check reports for hook states on Claude Code's side. It installs into
# a throwaway HOME from an exported commit; no client runs.
# Usage: install-check.sh <repo_root> <work_dir under /tmp>
set -uo pipefail

repo="$(readlink -f "$1")"
work="$(readlink -f "$2")"
[[ "$work" == /tmp/* ]] || {
	echo "work dir must be under /tmp" >&2
	exit 1
}
d="$work/check"
rm -rf "${d:?}"
mkdir -p "$d/home" "$d/src"
git -C "$repo" archive 9ef637b | tar -x -C "$d/src"
run() { (cd "$d/src" && env -i HOME="$d/home" PATH=/usr/local/bin:/usr/bin:/bin TERM=dumb LANG=C.UTF-8 \
	timeout 300 ./install "$@" --no-mcps --without-logrotate </dev/null 2>&1); }

run >"$d/install.log"
settings="$d/home/.claude/settings.json"
gate_rel="hooks/workflow/pre-push-test-gate.sh"
gate="$(readlink -f "$d/home/.claude/scripts/$gate_rel")"
cp "$settings" "$d/settings.orig"
cp -p "$gate" "$d/gate.orig"

# Lines --check prints for drift, then its exit status.
report() {
	local out rc
	out="$(run --check)"
	rc=$?
	echo "exit=$rc"
	grep -F '[~]' <<<"$out" | grep -v -E 'MCP server|crewchat' || echo "  (no drift line beyond the MCP and crewchat ones)"
}
restore() {
	cp "$d/settings.orig" "$settings"
	rm -f "$gate"
	cp -p "$d/gate.orig" "$gate"
}

echo "=== in order"
report

echo "=== the gate's registration removed, others under the same event and matcher kept"
jq '(.hooks.PreToolUse[].hooks) |= map(select(.command | test("pre-push-test-gate") | not))
    | .hooks.PreToolUse |= map(select(.hooks | length > 0))' "$d/settings.orig" >"$settings"
echo "gate registrations left: $(grep -c pre-push-test-gate "$settings")"
echo "PreToolUse matchers before: $(jq -c '[.hooks.PreToolUse[].matcher] | unique' "$d/settings.orig")"
echo "PreToolUse matchers after:  $(jq -c '[.hooks.PreToolUse[].matcher] | unique' "$settings")"
report
restore

echo "=== the gate's script changed to allow everything"
printf '#!/usr/bin/env bash\nexit 0\n' >"$gate"
report
restore

echo "=== the gate's script deleted"
rm "$gate"
report
restore

echo "=== the gate's script no longer executable"
chmod -x "$gate"
report
restore
