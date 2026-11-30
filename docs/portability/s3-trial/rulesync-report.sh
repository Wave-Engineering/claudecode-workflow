#!/usr/bin/env bash
# Run the recorded rulesync conversion on a fresh copy, sandboxed with no network, keeping
# its output: does it say what it dropped, and does it leave the first client's files alone?
# Needs <this dir>/rs/pkg holding rulesync (see README.md).
set -uo pipefail
S3="$(cd "$(dirname "$0")" && pwd)"
w="$S3/rs3"
rm -rf "$w"
mkdir -p "$w/home"
cp -a "$S3/home-pristine/.claude" "$w/home/.claude"
cp -a "$S3/rs/pkg" "$w/pkg"
snap() { (cd "$1" && find . -xdev -type f -print0 | xargs -0 -r sha256sum | sort -k2); }
snap "$w/home/.claude" >"$w/claude.before"
cli="$(jq -r 'if (.bin|type)=="string" then .bin else .bin.rulesync end' "$w/pkg/node_modules/rulesync/package.json")"
echo "rulesync $(jq -r .version "$w/pkg/node_modules/rulesync/package.json")"
bash "$S3/boxed.sh" "$w" "$w/home" "$w/home" node "$w/pkg/node_modules/rulesync/$cli" \
	convert --from claudecode --to codexcli -g -f rules,skills,hooks >"$w/convert.log" 2>&1
echo "exit=$?"
snap "$w/home/.claude" >"$w/claude.after"
echo ".claude after convert: $(cmp -s "$w/claude.before" "$w/claude.after" && echo unchanged || echo CHANGED) ($(wc -l <"$w/claude.after") files)"
echo "--- its whole output"
sed "s|$w|\$W|g" "$w/convert.log" | cut -c1-220 | head -40
echo "--- lines of output naming a dropped field or skipped piece: $(grep -ciE 'asyncRewake|onFailure|_comment|skip|drop|unsupported|ignored' "$w/convert.log")"
