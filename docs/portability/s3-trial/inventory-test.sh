#!/usr/bin/env bash
# Can the user tell what was installed? What the manifest lists, what the stamp says, and
# whether --check reports a hand-edited hook script and skill. Throwaway HOME only.
set -uo pipefail
S3="$(cd "$(dirname "$0")" && pwd)"
d="$S3/inventory-home"
rm -rf "$d"
cp -a "$S3/home-pristine" "$d"
# re-point the copied links at this copy
for l in "$d/.local/bin/"*; do
	[[ -L "$l" ]] || continue
	t="$(readlink "$l")"
	ln -sfn "${t/"$S3/home-pristine"/"$d"}" "$l"
done
m="$d/.local/bin/.cc-workflow-manifest"
echo "manifest lines: $(wc -l <"$m")"
echo "  naming skills: $(grep -c 'skills/' "$m")   naming settings.json: $(grep -c 'settings.json' "$m")"
sed -n 1,4p "$m" | sed "s|$S3/home-pristine|\$HOME|"
echo "stamp: $(head -c 300 "$d/.claude/.last-kit-install" | tr '\n' ' ')"
check() { (cd "$S3/export" && env -i HOME="$d" PATH=/usr/local/bin:/usr/bin:/bin TERM=dumb LANG=C.UTF-8 timeout 200 ./install --check --no-mcps </dev/null 2>&1); }
check >"$d.before.log"
echo "--check before edits: exit=$? drift lines=$(grep -c '\[~\]' "$d.before.log")"
echo '# hand edit' >>"$d/.claude/scripts/hooks/workflow/pr-ready-gate.sh"
echo 'hand edit' >>"$d/.claude/skills/vox/SKILL.md"
jq 'del(.hooks.PreToolUse)' "$d/.claude/settings.json" >"$d/s.tmp" && mv "$d/s.tmp" "$d/.claude/settings.json"
check >"$d.after.log"
echo "--check after editing a hook script, a skill, and removing the PreToolUse hooks: exit=$? drift lines=$(grep -c '\[~\]' "$d.after.log")"
grep '\[~\]' "$d.after.log" | sed "s|$d|\$HOME|g" | head -8
rm -rf "$d"
echo '--- credential-shaped files anywhere in the trial directories'
timeout 60 find "$S3" -xdev -type f \( -name 'auth.json' -o -name '.credentials.json' -o -name 'credentials.json' -o -name 'hosts.yml' -o -name '*.pem' -o -name 'id_*' -o -name '.env' \) -print | sed "s|$S3|\$S3|"
echo '(end)'
