#!/usr/bin/env bash
# S6: whether the SDLC tools are in the first model request when the server is slow to
# start, and what the session shows when it does not start at all, with and without
# `required = true`. A wrapper adds the delay. Local stand-in model, no network.
# Usage: server-startup.sh <work_dir under /tmp> <repo_root>
set -euo pipefail
work="$(readlink -f "$1")"
repo="$(readlink -f "$2")"
[[ "$work" == /tmp/* ]] || {
	echo "work dir must be under /tmp" >&2
	exit 1
}
s3="$repo/docs/portability/s3-trial"
box="$work/box"
rm -rf "${box:?}"
mkdir -p "$box/bin" "$box/cases"
cp "$s3/box/mock.py" "$box/mock.py"
cp "$HOME/.local/bin/sdlc-server" "$box/bin/sdlc-server"
node_dir="$(dirname "$(readlink -f "$(command -v node)")")"
# shellcheck disable=SC2016 # the wrapper expands $1 when it runs, not this script
printf '#!/usr/bin/env bash\nsleep "$1"\nexec "%s"\n' "$box/bin/sdlc-server" >"$box/bin/slow.sh"
printf '#!/usr/bin/env bash\necho "stand-in: the server cannot start" >&2\nexit 1\n' >"$box/bin/broken.sh"
chmod +x "$box/bin/slow.sh" "$box/bin/broken.sh"

cat >"$box/step.sh" <<INNER
#!/usr/bin/env bash
set -uo pipefail
c="\$1"
python3 -I "$box/mock.py" "\$c/plan.json" "\$c/port" "\$c/requests.jsonl" &
mock=\$!
for _ in \$(seq 100); do
	[[ -s "\$c/port" ]] && break
	python3 -c 'import time; time.sleep(0.1)'
done
{
	printf 'model = "stand-in"\nmodel_provider = "standin"\n'
	printf '[model_providers.standin]\nname = "standin"\nbase_url = "http://127.0.0.1:%s/v1"\nwire_api = "responses"\n' "\$(cat "\$c/port")"
	printf '[mcp_servers.sdlc-server]\n'
	cat "\$c/server.toml"
} >"\$HOME/.codex/config.toml"
cd "\$c/proj" || exit 1
start=\$(date +%s)
timeout 90 codex exec --json "run the scripted steps" </dev/null >"\$c/exec.jsonl" 2>"\$c/exec.err"
echo "\$?" >"\$c/exec.exit"
echo \$((\$(date +%s) - start)) >"\$c/seconds"
kill "\$mock" 2>/dev/null
INNER

# one <name> <server table body>
one() {
	local c="$box/cases/$1"
	mkdir -p "$c/home/.codex" "$c/proj"
	git init -q -b main "$c/proj"
	printf '%b' "$2" >"$c/server.toml"
	echo '[]' >"$c/plan.json"
	bash "$s3/boxed.sh" "$box" "$c/home" "$c/home" \
		env PATH="$node_dir:/usr/bin" \
		bash "$box/step.sh" "$c" >"$c/step.log" 2>&1 || true
	echo "== $1: codex exit $(cat "$c/exec.exit" 2>/dev/null || echo '?') after $(cat "$c/seconds" 2>/dev/null || echo '?') s"
	python3 -I - "$c/requests.jsonl" <<'PY'
import json, pathlib, sys
p = pathlib.Path(sys.argv[1])
lines = p.read_text().splitlines() if p.exists() else []
if not lines:
    print("  no model request was made")
for number, line in enumerate(lines, 1):
    tools = json.loads(line)["body"].get("tools", [])
    found = [len(t.get("tools", [])) for t in tools if t.get("name") == "mcp__sdlc_server"]
    print(f"  request {number}: SDLC tools offered: {found[0] if found else 0}")
PY
	grep -v -e 'PATH aliases' -e 'Reading additional input' "$c/exec.err" | cut -c1-220 | sed "s#$box#<box>#g; s/^/  stderr: /" || true
	grep -e '"type":"error"' -e '"type":"turn.failed"' "$c/exec.jsonl" | grep -v 'Model metadata' | cut -c1-220 | sed "s#$box#<box>#g; s/^/  event: /" || true
}

# control: the wrapper with no delay must still start the real server
one wrapper-control "command = \"$box/bin/slow.sh\"\nargs = [\"0\"]\nrequired = true\n"
slow="command = \"$box/bin/slow.sh\"\nargs = [\"8\"]\n"
one slow-default "$slow"
one slow-required "${slow}required = true\n"
one broken-default "command = \"$box/bin/broken.sh\"\n"
one broken-required "command = \"$box/bin/broken.sh\"\nrequired = true\n"
# the right path: a server that starts normally, with the setting on
one normal-required "command = \"$box/bin/sdlc-server\"\nrequired = true\n"
