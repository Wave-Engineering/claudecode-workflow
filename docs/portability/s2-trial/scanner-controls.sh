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
common=(--no-banner --redact -l error)

# answer <command>...: gitleaks exits 1 when it finds something, 0 when it does not
answer() {
	local rc=0
	"$@" >/dev/null 2>&1 || rc=$?
	case $rc in
	0) echo "no " ;;
	1) echo "YES" ;;
	*) echo "err$rc" ;;
	esac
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
for name in msg tagmsg refname merge attr binary comment; do
	# History scans run in the repository that pushed: Git applies .gitattributes from a
	# working tree, and a bare remote has none. The raw scans read what reached the remote.
	cd "$work/box/cases/native-$name/proj"
	history=("$(answer history_scan --all)" "$(answer history_scan '--all -m')" "$(answer history_scan '--all --text')")
	cd "$work/box/cases/native-$name/remote.git"
	printf '%-16s %-8s %-8s %-8s %-8s %-12s\n' "$name" "${history[@]}" \
		"$(answer raw_scan)" \
		"$(answer raw_scan --ignore-gitleaks-allow)"
done
