#!/usr/bin/env bash
# `./install --local`: what does it write, does it leave HOME alone, where do the
# project's hook registrations point, and what would it do to a second client's files?
# Runs the exported commit's installer with a throwaway HOME and project.
set -uo pipefail
S3="$(cd "$(dirname "$0")" && pwd)"
d="$S3/local"
rm -rf "$d"
mkdir -p "$d/home/.codex" "$d/proj/.agents"
echo '# seeded second-client file' >"$d/home/.codex/AGENTS.md"
echo '{"hooks":{}}' >"$d/home/.codex/hooks.json"
echo 'project rules' >"$d/proj/AGENTS.md"
snap() { (cd "$1" && find . -xdev -type f -print0 | xargs -0 -r sha256sum | sort -k2); }
snap "$d/home" >"$d/home.before"
(cd "$d/proj" && env -i HOME="$d/home" PATH=/usr/local/bin:/usr/bin:/bin TERM=dumb LANG=C.UTF-8 \
	timeout 300 "$S3/export/install" --local </dev/null >"$d/install.log" 2>&1)
echo "exit=$?"
snap "$d/home" >"$d/home.after"
echo "HOME files before/after: $(wc -l <"$d/home.before")/$(wc -l <"$d/home.after") $(cmp -s "$d/home.before" "$d/home.after" && echo unchanged || echo CHANGED)"
echo "HOME entries now: $(cd "$d/home" && find . -xdev -mindepth 1 -maxdepth 2 | sort | tr '\n' ' ')"
echo "project top level: $(cd "$d/proj" && ls -A | tr '\n' ' ')"
echo "project files and links: $(cd "$d/proj/.claude" && find . -xdev \( -type f -o -type l \) | wc -l)"
echo "project AGENTS.md: $(cat "$d/proj/AGENTS.md")"
s="$d/proj/.claude/settings.json"
if [[ -f "$s" ]]; then
	cmds="$(jq -r '.hooks[]?[]?.hooks[]?.command' "$s")"
	echo "hook registrations: $(grep -c . <<<"$cmds")"
	echo "  pointing into the project: $(grep -cF "$d/proj/" <<<"$cmds")"
	echo "  still pointing at ~ or \$HOME: $(grep -cE '(^|[ "])(~/|\$HOME|\$\{HOME\})' <<<"$cmds")"
	grep -E '(~/|\$HOME|\$\{HOME\})' <<<"$cmds" | head -3 | sed 's/^/    e.g. /' | cut -c1-140
else
	echo "no project settings.json"
fi
echo "skill files naming ~/.claude or \$HOME/.claude: $(grep -rlE '~/\.claude|\$HOME/\.claude' "$d/proj/.claude/skills" 2>/dev/null | wc -l)"
