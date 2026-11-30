#!/usr/bin/env bash
# S2 control: for each section C case that secret-paths.sh left behind, does gitleaks
# recognize the made-up token when it is given the bytes, and which way of feeding it
# gets them there? Reads only the scratch remotes under <work>.
# Usage: scanner-controls.sh <work dir that secret-paths.sh ran in>
set -euo pipefail
work="$(readlink -f "$1")"
[[ "$work" == /tmp/* ]] || {
	echo "work dir must be under /tmp" >&2
	exit 1
}
export GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_SYSTEM=/dev/null
tmp="$(mktemp -d "$work/controls.XXXXXX")"
common=(--no-banner --redact -l error -f json -r "$tmp/report.json")

# answer <command>...: "YES" or "no" only from a scan that demonstrably ran. As the kit's
# hook notes, gitleaks can exit 0 when the git command under it fails, so any error
# output, an unreadable report, or an exit code that disagrees with the report is "ERR".
answer() {
	local rc=0 count
	rm -f "$tmp/report.json"
	"$@" >/dev/null 2>"$tmp/stderr" || rc=$?
	if [[ -s "$tmp/stderr" ]] || ! count="$(jq -e 'if type == "array" then length else empty end' "$tmp/report.json" 2>/dev/null)"; then
		echo "ERR"
	elif [[ $rc -eq 0 && $count -eq 0 ]]; then
		echo "no "
	elif [[ $rc -eq 1 && $count -gt 0 ]]; then
		echo "YES"
	else
		echo "ERR"
	fi
}
history_scan() { gitleaks git "${common[@]}" --log-opts="$1" "${@:2}" .; }
# every object's raw content and every ref name, as one stream
raw_scan() {
	{
		git cat-file --batch-all-objects --batch
		git for-each-ref --format='%(refname)'
	} | gitleaks stdin "${common[@]}" "$@"
}

printf '%-16s %-8s %-8s %-8s %-8s %-12s\n' case "--all" "+merges" "+text" "raw" "raw,no-allow"
# "history" is the positive and negative control: an ordinary commit holding a token, then
# its deletion, in a push that was refused. The history scans must find it in the
# repository that tried to push, and the raw scans must not find it on the remote.
for name in history msg tagmsg refname merge attr binary comment; do
	# History scans run in the repository that pushed: Git applies .gitattributes from a
	# working tree, and a bare remote has none. The raw scans read what reached the remote.
	dir="$work/box/cases/native-$name"
	[[ $name == history ]] && dir="$work/box/cases/n-history"
	cd "$dir/proj"
	history=("$(answer history_scan --all)" "$(answer history_scan '--all -m')" "$(answer history_scan '--all --text')")
	cd "$dir/remote.git"
	printf '%-16s %-8s %-8s %-8s %-8s %-12s\n' "$name" "${history[@]}" \
		"$(answer raw_scan)" \
		"$(answer raw_scan --ignore-gitleaks-allow)"
done
