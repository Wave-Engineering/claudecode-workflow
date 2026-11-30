#!/usr/bin/env bash
# Run a command in bwrap: no network, the real /home hidden, only <work> writable.
# Usage: boxed.sh <work_dir_under_tmp> <home_inside_work> <cwd_inside_work> cmd...
set -euo pipefail
work="$1" home="$2" cwd="$3"
shift 3
[[ "$work" == /tmp/* ]] || {
	echo "refusing: work dir must be under /tmp" >&2
	exit 1
}
node_root="$(dirname "$(dirname "$(readlink -f "$(command -v node)")")")"
exec bwrap --unshare-all --die-with-parent --new-session \
	--ro-bind /usr /usr --symlink usr/bin /bin --symlink usr/lib /lib --symlink usr/lib64 /lib64 \
	--ro-bind /etc /etc --proc /proc --dev /dev --tmpfs /tmp --tmpfs /home \
	--ro-bind "$node_root" "$node_root" \
	--bind "$work" "$work" \
	--clearenv --setenv HOME "$home" --setenv PATH "$node_root/bin:/usr/bin" \
	--setenv TERM dumb --setenv LANG C.UTF-8 \
	--chdir "$cwd" "$@"
