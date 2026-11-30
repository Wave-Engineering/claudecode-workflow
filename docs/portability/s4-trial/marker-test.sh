#!/usr/bin/env bash
# What the kit-hooks-alive marker does and does not show. Each case runs the real
# script in a throwaway HOME. Usage: marker-test.sh <repo_root> <work_dir under /tmp>
set -uo pipefail

repo="$(readlink -f "$1")"
work="$(readlink -f "$2")"
[[ "$work" == /tmp/* ]] || {
	echo "work dir must be under /tmp" >&2
	exit 1
}
beacon="$repo/scripts/hooks/workflow/kit-hooks-alive.sh"
home="$work/home"
marker="$home/.claude/.kit-hooks-alive"
rm -rf "${home:?}"
mkdir -p "$home"

run() { env -i HOME="$1" PATH=/usr/bin:/bin bash "$beacon" </dev/null; }

echo "--- 1. run by hand, with no client at all"
run "$home"
echo "exit=$? marker=$(cat "$marker" 2>/dev/null || echo absent)"

echo "--- 2. forged by any process that can write HOME"
echo 2020-01-01T00:00:00Z >"$marker"
echo "marker=$(cat "$marker")"

echo "--- 3. what the marker names: its whole content, after a run"
run "$home"
echo "bytes=$(wc -c <"$marker") lines=$(wc -l <"$marker")"

echo "--- 4. no other kit hook installed or present"
echo "files under the temporary HOME:"
(cd "$home" && find . -type f | sort)

echo "--- 5. a second session in the same HOME overwrites it"
first="$(cat "$marker")"
sleep 1
run "$home"
echo "first=$first second=$(cat "$marker")"

echo "--- 6. marker cannot be written: what the session is told"
rm -f "$marker"
mkdir "$marker"
out="$(run "$home" 2>&1)"
echo "exit=$? output_bytes=${#out}"
rmdir "$marker"

echo "--- 6b. which stream carries that message"
mkdir "$marker"
echo "stdout_bytes=$(run "$home" 2>/dev/null | wc -c)"
rmdir "$marker"

echo "--- 6c. an old marker that cannot be rewritten keeps its old value"
echo 2020-01-01T00:00:00Z >"$marker"
chmod 400 "$marker"
run "$home" >/dev/null 2>&1
echo "exit=$? marker=$(cat "$marker")"
rm -f "$marker"

echo "--- 7. no HOME"
out="$(env -i PATH=/usr/bin:/bin bash "$beacon" </dev/null 2>&1)"
echo "exit=$? output_bytes=${#out}"
